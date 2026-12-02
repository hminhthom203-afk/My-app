import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase';
import { MusicTrack } from '../types';
import { base64ToUint8Array, isGitHubMediaUrl, normalizeMediaUrl } from './mediaHelpers';

type SynthPreset = NonNullable<MusicTrack['synthPreset']>;

interface PresetScore {
  bpm: number;
  melody: number[]; // MIDI note numbers, 0 = rest
  bass: number[];
  waveform: OscillatorType;
}

const PRESETS: Record<SynthPreset, PresetScore> = {
  rose_waltz: {
    bpm: 92,
    waveform: 'sine',
    melody: [
      76, 79, 83, 84, 83, 79, 76, 79,
      74, 78, 81, 83, 81, 78, 74, 0,
      72, 76, 79, 83, 81, 79, 76, 74,
      76, 79, 81, 79, 76, 74, 72, 0,
    ],
    bass: [
      57, 64, 69, 64, 57, 64, 69, 64,
      55, 62, 67, 62, 55, 62, 67, 62,
      53, 60, 65, 60, 53, 60, 65, 60,
      52, 59, 64, 59, 52, 59, 64, 59,
    ],
  },
  cotton_lullaby: {
    bpm: 78,
    waveform: 'triangle',
    melody: [
      72, 76, 79, 84, 83, 79, 76, 0,
      74, 77, 81, 84, 81, 79, 77, 0,
      76, 79, 83, 86, 84, 83, 79, 76,
      74, 76, 79, 76, 72, 0, 72, 0,
    ],
    bass: [
      48, 55, 60, 55, 48, 55, 60, 55,
      50, 57, 62, 57, 50, 57, 62, 57,
      52, 59, 64, 59, 52, 59, 64, 59,
      48, 55, 60, 55, 48, 55, 60, 55,
    ],
  },
  velvet_nocturne: {
    bpm: 72,
    waveform: 'sine',
    melody: [
      69, 72, 76, 79, 76, 74, 72, 0,
      67, 71, 74, 79, 76, 74, 71, 0,
      65, 69, 72, 76, 74, 72, 69, 0,
      64, 69, 72, 71, 69, 0, 69, 0,
    ],
    bass: [
      45, 52, 57, 60, 45, 52, 57, 60,
      43, 50, 55, 59, 43, 50, 55, 59,
      41, 48, 53, 57, 41, 48, 53, 57,
      40, 47, 52, 55, 45, 52, 57, 52,
    ],
  },
  petal_breeze: {
    bpm: 96,
    waveform: 'sine',
    melody: [
      79, 81, 83, 86, 83, 81, 79, 76,
      74, 76, 79, 81, 79, 76, 74, 0,
      76, 79, 81, 83, 86, 83, 81, 79,
      76, 74, 72, 74, 76, 79, 76, 0,
    ],
    bass: [
      55, 62, 67, 62, 55, 62, 67, 62,
      50, 57, 62, 57, 50, 57, 62, 57,
      52, 59, 64, 59, 52, 59, 64, 59,
      48, 55, 60, 55, 48, 55, 60, 55,
    ],
  },
};

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

interface MediaControlsCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  onStop: () => void;
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private audioEl: HTMLAudioElement | null = null;

  private sfxEnabled = true;
  private isPlayingMusic = false;
  private volume = 1;
  private currentTrack: MusicTrack | null = null;
  private lastHoverAt = 0;
  private onTrackEndedCb: (() => void) | null = null;
  private onPlaybackChangeCb: ((playing: boolean) => void) | null = null;
  private mediaControls: MediaControlsCallbacks | null = null;
  private mediaHandlersRegistered = false;
  private playRequestId = 0;
  private activePlayKey = '';
  private activePlayGestured = false;
  private activePlayPromise: Promise<'playing' | 'blocked' | 'error' | 'superseded'> | null = null;
  private chunkObjectUrls = new Map<string, string>();
  private chunkPrefetchPromises = new Map<string, Promise<string>>();
  private synthWavUrls = new Map<SynthPreset, string>();
  private githubProxyPreferredUrls = new Set<string>();
  private warmupEl: HTMLAudioElement | null = null;
  private warmupUrl = '';
  private timeListeners = new Set<(currentTime: number, duration: number) => void>();
  private isUsingSynthLoop = false;
  private loopSingle = false;
  private isInternalTransition = false;
  private isPrimingAudio = false;
  private isPrimed = false;
  private tinySilentWavUrl: string | null = null;
  private lastPositionSyncAt = 0;

  public setLoopSingle(enabled: boolean) {
    this.loopSingle = enabled;
    if (this.audioEl && !this.isPrimingAudio && this.audioEl.src !== this.tinySilentWavUrl) {
      this.audioEl.loop = this.isUsingSynthLoop || enabled;
    }
  }

  public setOnTrackEnded(cb: (() => void) | null) {
    this.onTrackEndedCb = cb;
  }

  public setOnPlaybackChange(cb: ((playing: boolean) => void) | null) {
    this.onPlaybackChangeCb = cb;
  }

  public setMediaControls(callbacks: MediaControlsCallbacks | null) {
    this.mediaControls = callbacks;
    this.registerMediaActionHandlers();
  }

  public onTimeUpdate(cb: (currentTime: number, duration: number) => void): () => void {
    this.timeListeners.add(cb);
    cb(this.getCurrentTime(), this.getDuration());
    return () => {
      this.timeListeners.delete(cb);
    };
  }

  public getCurrentTime(): number {
    return this.audioEl && !Number.isNaN(this.audioEl.currentTime) ? this.audioEl.currentTime : 0;
  }

  public getDuration(): number {
    return this.audioEl && !Number.isNaN(this.audioEl.duration) ? this.audioEl.duration : 0;
  }

  public seek(seconds: number) {
    if (this.audioEl && Number.isFinite(seconds)) {
      const maxDur = this.audioEl.duration || 0;
      this.audioEl.currentTime =
        maxDur > 0 ? Math.max(0, Math.min(maxDur, seconds)) : Math.max(0, seconds);
      this.notifyTimeUpdate();
      this.updateMediaPositionState(true);
    }
  }

  private notifyTimeUpdate() {
    const cur = this.getCurrentTime();
    const dur = this.getDuration();
    this.timeListeners.forEach((cb) => cb(cur, dur));
  }

  private getTinySilentWavUrl(): string {
    if (this.tinySilentWavUrl) return this.tinySilentWavUrl;
    const sampleRate = 8000;
    const numSamples = 800; // 0.1s
    const buffer = new ArrayBuffer(44 + numSamples);
    const view = new DataView(buffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + numSamples, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate, true);
    view.setUint16(32, 1, true);
    view.setUint16(34, 8, true);
    writeStr(36, 'data');
    view.setUint32(40, numSamples, true);
    new Uint8Array(buffer, 44).fill(128);
    const blob = new Blob([buffer], { type: 'audio/wav' });
    this.tinySilentWavUrl = URL.createObjectURL(blob);
    return this.tinySilentWavUrl;
  }

  private getSynthWavUrl(presetKey: SynthPreset): string {
    const cached = this.synthWavUrls.get(presetKey);
    if (cached) return cached;

    const score = PRESETS[presetKey] || PRESETS.rose_waltz;
    const sampleRate = 22050;
    const stepSec = 60 / score.bpm / 2;
    const totalSteps = score.melody.length;
    const totalSamples = Math.max(1, Math.floor(totalSteps * stepSec * sampleRate));
    const mix = new Float32Array(totalSamples);

    const addNote = (
      startSec: number,
      durationSec: number,
      freq: number,
      peak: number,
      waveform: OscillatorType
    ) => {
      const startSample = Math.floor(startSec * sampleRate);
      const lenSamples = Math.floor(durationSec * sampleRate);
      const attackSamples = Math.max(1, Math.floor(0.02 * sampleRate));

      for (let i = 0; i < lenSamples; i++) {
        const idx = (startSample + i) % totalSamples;
        const t = i / sampleRate;
        const envAttack = i < attackSamples ? i / attackSamples : 1;
        const envDecay = Math.exp(-3.8 * (i / lenSamples));
        const env = envAttack * envDecay;
        const phase = 2 * Math.PI * freq * t;
        let sample = Math.sin(phase);
        if (waveform === 'triangle') {
          sample = (2 / Math.PI) * Math.asin(Math.sin(phase));
        }
        mix[idx] += sample * peak * env;
      }
    };

    for (let step = 0; step < totalSteps; step++) {
      const startSec = step * stepSec;
      const mNote = score.melody[step % score.melody.length];
      const bNote = score.bass[step % score.bass.length];

      if (mNote > 0) {
        addNote(startSec, 0.72, midiToFreq(mNote), 0.24, score.waveform);
        addNote(startSec + 0.01, 0.35, midiToFreq(mNote + 12), 0.055, 'sine');
      }
      if (bNote > 0 && step % 2 === 0) {
        addNote(startSec, 1.05, midiToFreq(bNote), 0.14, 'sine');
      }
    }

    // Smooth fade-in/out over 4ms at loop seam to prevent clicks
    const fadeSamples = Math.min(Math.floor(0.004 * sampleRate), Math.floor(totalSamples / 4));
    for (let i = 0; i < fadeSamples; i++) {
      const k = i / fadeSamples;
      mix[i] *= k;
      mix[totalSamples - 1 - i] *= k;
    }

    const buffer = new ArrayBuffer(44 + totalSamples * 2);
    const view = new DataView(buffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    for (let i = 0; i < totalSamples; i++) {
      const clamped = Math.max(-0.95, Math.min(0.95, mix[i]));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const blob = new Blob([buffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    this.synthWavUrls.set(presetKey, url);
    return url;
  }

  private getCandyArtworkUrl(): string {
    if (typeof window === 'undefined') return '';
    return `${window.location.origin}/assets/aistudio/b3d0d8ea8ac20daa182418f5c4ed3de2_3adce6a1.jpg`;
  }

  private registerMediaActionHandlers() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    if (this.mediaHandlersRegistered) return;
    this.mediaHandlersRegistered = true;

    const session = navigator.mediaSession;
    const setHandler = (
      action: MediaSessionAction,
      handler: MediaSessionActionHandler | null
    ) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Unsupported action in this browser
      }
    };

    setHandler('play', () => {
      if (this.mediaControls) {
        this.mediaControls.onPlay();
      } else if (this.currentTrack) {
        void this.resumeOrPlayTrack(this.currentTrack);
      }
    });

    setHandler('pause', () => {
      if (this.mediaControls) {
        this.mediaControls.onPause();
      } else {
        this.pauseMusic();
        this.onPlaybackChangeCb?.(false);
      }
    });

    setHandler('stop', () => {
      if (this.mediaControls) {
        this.mediaControls.onStop();
      } else {
        this.stopMusic();
        this.onPlaybackChangeCb?.(false);
      }
    });

    setHandler('nexttrack', () => {
      this.mediaControls?.onNext();
    });

    setHandler('previoustrack', () => {
      this.mediaControls?.onPrev();
    });

    setHandler('seekto', (details) => {
      if (typeof details.seekTime === 'number') {
        this.seek(details.seekTime);
      }
    });

    setHandler('seekbackward', (details) => {
      this.seek(this.getCurrentTime() - (details.seekOffset || 10));
    });

    setHandler('seekforward', (details) => {
      this.seek(this.getCurrentTime() + (details.seekOffset || 10));
    });
  }

  public syncMediaSession(track: MusicTrack | null, playing: boolean) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    this.registerMediaActionHandlers();

    if (!track) {
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // ignore
      }
      return;
    }

    try {
      const artworkSrc = this.getCandyArtworkUrl();
      session.metadata = new MediaMetadata({
        title: track.title || 'Nhạc nền Ăn Kẹo Hong',
        artist: (track.artist || '').trim() || 'Ăn Kẹo Hong',
        album: 'Hộp Nhạc Ăn Kẹo Hong',
        artwork: artworkSrc
          ? [{ src: artworkSrc, sizes: '512x512', type: 'image/jpeg' }]
          : [],
      });
      session.playbackState = playing ? 'playing' : 'paused';
    } catch {
      // ignore MediaMetadata errors
    }

    this.updateMediaPositionState(true);
  }

  private updateMediaPositionState(force = false) {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    const session = navigator.mediaSession;
    if (typeof session.setPositionState !== 'function' || !this.audioEl) return;

    const now = performance.now();
    if (!force && now - this.lastPositionSyncAt < 900) return;
    this.lastPositionSyncAt = now;

    const duration = this.audioEl.duration;
    const position = this.audioEl.currentTime;
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(position)) return;

    try {
      session.setPositionState({
        duration,
        playbackRate: this.audioEl.playbackRate || 1,
        position: Math.max(0, Math.min(duration, position)),
      });
    } catch {
      // ignore invalid position state
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 1;
      this.masterGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxEnabled ? 0.35 : 0;
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public unlock() {
    this.ensureContext();
    this.ensureAudioEl();
  }

  public primeOnUserGesture() {
    this.ensureContext();
    const audio = this.ensureAudioEl();
    if (this.isPrimed || this.isPlayingMusic || this.isPrimingAudio) return;
    try {
      this.isInternalTransition = true;
      this.isPrimingAudio = true;
      audio.src = this.getTinySilentWavUrl();
      audio.loop = true;
      audio.volume = 0.001;
      void audio
        .play()
        .then(() => {
          this.isPrimed = true;
        })
        .catch(() => {
          if (audio.src === this.tinySilentWavUrl) {
            this.isPrimingAudio = false;
          }
        })
        .finally(() => {
          this.isInternalTransition = false;
        });
    } catch {
      this.isPrimingAudio = false;
      this.isInternalTransition = false;
    }
  }

  public setSfxEnabled(enabled: boolean) {
    this.sfxEnabled = enabled;
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(enabled ? 0.35 : 0, this.ctx.currentTime, 0.04);
    }
  }

  public getSfxEnabled() {
    return this.sfxEnabled;
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.audioEl) {
      this.audioEl.volume = this.volume;
    }
  }

  public getVolume() {
    return this.volume;
  }

  private playTone(
    freq: number,
    duration: number,
    type: OscillatorType = 'sine',
    peak = 0.2,
    delay = 0
  ) {
    if (!this.sfxEnabled) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(peak, now + 0.025);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(env);
    env.connect(this.sfxGain);

    osc.start(now);
    osc.stop(now + duration + 0.04);
  }

  public playChime() {
    this.playTone(880, 0.22, 'sine', 0.16, 0);
    this.playTone(1318.5, 0.28, 'triangle', 0.1, 0.04);
  }

  public playHoverTick() {
    const now = performance.now();
    if (now - this.lastHoverAt < 140) return;
    this.lastHoverAt = now;
    this.playTone(1046.5, 0.12, 'sine', 0.06, 0);
  }

  public playHeartPop() {
    this.playTone(659.25, 0.14, 'sine', 0.18, 0);
    this.playTone(987.77, 0.18, 'sine', 0.16, 0.06);
    this.playTone(1318.5, 0.26, 'triangle', 0.12, 0.12);
  }

  public playSparkle() {
    const notes = [659.25, 783.99, 987.77, 1174.66, 1318.5];
    notes.forEach((n, idx) => {
      this.playTone(n, 0.35, 'sine', 0.12, idx * 0.055);
    });
  }

  public playPageTurn() {
    this.playTone(587.33, 0.18, 'sine', 0.12, 0);
    this.playTone(880, 0.24, 'sine', 0.1, 0.05);
  }

  public playSuccess() {
    this.playTone(523.25, 0.18, 'triangle', 0.15, 0);
    this.playTone(783.99, 0.32, 'sine', 0.18, 0.08);
  }

  private stopAudioOnly() {
    if (this.audioEl) {
      this.isInternalTransition = true;
      try {
        this.audioEl.pause();
        if (this.audioEl.readyState > 0) {
          try {
            this.audioEl.currentTime = 0;
          } catch {
            // Ignore InvalidStateError on uninitialized media
          }
        }
      } finally {
        this.isInternalTransition = false;
      }
    }
    this.isUsingSynthLoop = false;
  }

  private ensureAudioEl(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = document.createElement('audio');
      this.audioEl.setAttribute('playsinline', 'true');
      this.audioEl.setAttribute('webkit-playsinline', 'true');
      this.audioEl.setAttribute('aria-hidden', 'true');
      this.audioEl.preload = 'auto';
      this.audioEl.style.display = 'none';

      this.audioEl.addEventListener('timeupdate', () => {
        if (this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) return;
        this.notifyTimeUpdate();
        this.updateMediaPositionState(false);
      });

      this.audioEl.addEventListener('durationchange', () => {
        if (this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) return;
        this.notifyTimeUpdate();
        this.updateMediaPositionState(true);
      });

      this.audioEl.addEventListener('seeked', () => {
        if (this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) return;
        this.updateMediaPositionState(true);
      });

      this.audioEl.addEventListener('pause', () => {
        if (this.isInternalTransition || this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) {
          return;
        }
        if (this.isPlayingMusic && this.audioEl && !this.audioEl.ended) {
          this.isPlayingMusic = false;
          this.syncMediaSession(this.currentTrack, false);
          this.onPlaybackChangeCb?.(false);
        }
      });

      this.audioEl.addEventListener('play', () => {
        this.isPrimed = true;
        if (this.isInternalTransition || this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) {
          return;
        }
        if (!this.isPlayingMusic && this.currentTrack) {
          this.isPlayingMusic = true;
          this.syncMediaSession(this.currentTrack, true);
          this.onPlaybackChangeCb?.(true);
        }
      });

      this.audioEl.addEventListener('ended', () => {
        if (this.isUsingSynthLoop || this.isPrimingAudio || this.audioEl?.src === this.tinySilentWavUrl) {
          return;
        }
        this.notifyTimeUpdate();
        if (this.onTrackEndedCb) {
          this.onTrackEndedCb();
        } else if (this.audioEl && this.isPlayingMusic) {
          this.audioEl.currentTime = 0;
          void this.audioEl.play().catch(() => {});
        }
      });
    }

    if (typeof document !== 'undefined' && document.body && !this.audioEl.isConnected) {
      document.body.appendChild(this.audioEl);
    }

    return this.audioEl;
  }

  private async resolveChunkedTrackUrl(track: MusicTrack): Promise<string> {
    const cacheKey = `${track.id}|${track.audioUrl}`;
    const existing = this.chunkObjectUrls.get(cacheKey);
    if (existing) return existing;

    const pending = this.chunkPrefetchPromises.get(cacheKey);
    if (pending) return pending;

    const promise = (async () => {
      const parts = track.audioUrl.split(':');
      const expectedCount = Number(parts[1]) || 0;
      const mimeType = parts.slice(2).join(':') || 'audio/mpeg';

      let sorted: Array<{ index?: number; data?: string; mimeType?: string }> = [];
      for (let attempt = 0; attempt < 4; attempt++) {
        const snap = await getDocs(collection(db, 'tracks', track.id, 'chunks'));
        sorted = snap.docs
          .map((d) => d.data() as { index?: number; data?: string; mimeType?: string })
          .sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

        if (sorted.length > 0 && (expectedCount === 0 || sorted.length >= expectedCount)) {
          break;
        }
        if (attempt < 3) {
          await new Promise((resolve) => window.setTimeout(resolve, 700));
        }
      }

      if (sorted.length === 0) {
        throw new Error('Không tìm thấy dữ liệu âm thanh của bài hát.');
      }

      const byteArrays: Uint8Array<ArrayBuffer>[] = sorted
        .filter((c) => typeof c.data === 'string' && c.data.length > 0)
        .map((c) => new Uint8Array(base64ToUint8Array(c.data!)));

      const resolvedMime = sorted[0]?.mimeType || mimeType;
      const blob = new Blob(byteArrays, { type: resolvedMime });
      const objectUrl = URL.createObjectURL(blob);
      this.chunkObjectUrls.set(cacheKey, objectUrl);
      return objectUrl;
    })();

    this.chunkPrefetchPromises.set(cacheKey, promise);
    try {
      return await promise;
    } catch (err) {
      this.chunkPrefetchPromises.delete(cacheKey);
      throw err;
    }
  }

  private ensureWarmupEl(): HTMLAudioElement | null {
    if (typeof document === 'undefined') return null;
    if (!this.warmupEl) {
      this.warmupEl = document.createElement('audio');
      this.warmupEl.muted = true;
      this.warmupEl.preload = 'auto';
      this.warmupEl.setAttribute('aria-hidden', 'true');
      this.warmupEl.style.display = 'none';
      this.warmupEl.addEventListener('error', () => {
        const failedSrc = this.warmupUrl;
        if (!failedSrc) return;
        if (isGitHubMediaUrl(failedSrc) && !failedSrc.includes('/api/github-media')) {
          this.githubProxyPreferredUrls.add(failedSrc);
          const proxyUrl = `/api/github-media?url=${encodeURIComponent(failedSrc)}&kind=audio`;
          if (this.warmupEl && this.warmupUrl === failedSrc) {
            this.warmupUrl = proxyUrl;
            this.warmupEl.src = proxyUrl;
          }
        }
      });
    }
    if (document.body && !this.warmupEl.isConnected) {
      document.body.appendChild(this.warmupEl);
    }
    return this.warmupEl;
  }

  public preloadTrack(track: MusicTrack) {
    if (!track) return;
    const rawUrl = (track.audioUrl || '').trim();
    if (rawUrl.startsWith('chunks:')) {
      void this.resolveChunkedTrackUrl(track).catch(() => {});
      return;
    }
    if (!rawUrl) {
      this.getSynthWavUrl(track.synthPreset || 'rose_waltz');
      return;
    }

    const directUrl = normalizeMediaUrl(rawUrl, 'audio');
    const targetUrl =
      isGitHubMediaUrl(rawUrl) &&
      this.githubProxyPreferredUrls.has(directUrl) &&
      !directUrl.startsWith('/api/github-media')
        ? `/api/github-media?url=${encodeURIComponent(directUrl)}&kind=audio`
        : directUrl;

    let resolvedTarget = targetUrl;
    try {
      resolvedTarget = new URL(targetUrl, window.location.href).href;
    } catch {
      // keep raw
    }

    if (this.audioEl?.src === resolvedTarget || this.warmupUrl === targetUrl) {
      return;
    }

    const warmup = this.ensureWarmupEl();
    if (warmup) {
      this.warmupUrl = targetUrl;
      warmup.src = resolvedTarget;
    }
  }

  private async startAudioSrc(
    srcUrl: string,
    loop: boolean,
    isSynth: boolean,
    track: MusicTrack,
    reqId: number
  ): Promise<'playing' | 'blocked' | 'error' | 'superseded'> {
    if (reqId !== this.playRequestId) return 'superseded';
    const audio = this.ensureAudioEl();
    this.isInternalTransition = true;
    this.isPrimingAudio = false;
    try {
      this.isUsingSynthLoop = isSynth;
      audio.loop = loop || this.loopSingle;
      let resolvedSrc = srcUrl;
      try {
        resolvedSrc = new URL(srcUrl, window.location.href).href;
      } catch {
        // Keep raw srcUrl (e.g. blob:)
      }
      const needsReload =
        Boolean(audio.error) || audio.networkState === 3 || audio.src !== resolvedSrc;
      if (needsReload) {
        audio.src = resolvedSrc;
        if (audio.error || audio.networkState === 3) {
          audio.load();
        }
      } else if (audio.ended || audio.currentTime > 0) {
        if (audio.readyState > 0) {
          try {
            audio.currentTime = 0;
          } catch {
            // ignore
          }
        }
      }
      audio.volume = this.volume;
    } finally {
      this.isInternalTransition = false;
    }

    // Update MediaSession immediately before play() so Android Chrome / Cốc Cốc keeps background AudioFocus & notification alive across tracks
    if (this.isPrimed || this.isPlayingMusic) {
      this.syncMediaSession(track, true);
    }

    try {
      await audio.play();
      if (reqId !== this.playRequestId) return 'superseded';
      this.isPrimed = true;
      this.isPlayingMusic = true;
      this.syncMediaSession(track, true);
      this.onPlaybackChangeCb?.(true);
      return 'playing';
    } catch (err) {
      if (reqId !== this.playRequestId) return 'superseded';
      const errName = (err as { name?: string })?.name || '';
      if (errName === 'NotAllowedError') {
        this.isPlayingMusic = false;
        this.syncMediaSession(track, false);
        this.onPlaybackChangeCb?.(false);
        return 'blocked';
      }
      this.isPlayingMusic = false;
      this.onPlaybackChangeCb?.(false);
      return 'error';
    }
  }

  public async playTrack(
    track: MusicTrack,
    fromGesture = false
  ): Promise<'playing' | 'blocked' | 'error' | 'superseded'> {
    const attemptKey = `${track.id}|${track.audioUrl}`;
    if (
      this.activePlayPromise &&
      this.activePlayKey === attemptKey &&
      (this.activePlayGestured || !fromGesture)
    ) {
      return this.activePlayPromise;
    }

    if (typeof document === 'undefined' || !document.hidden) {
      this.ensureContext();
    }
    this.currentTrack = track;
    const reqId = ++this.playRequestId;
    this.activePlayKey = attemptKey;
    this.activePlayGestured = fromGesture;

    const promise = (async (): Promise<'playing' | 'blocked' | 'error' | 'superseded'> => {
      try {
        const rawUrl = (track.audioUrl || '').trim();
        if (rawUrl.length > 0) {
          if (rawUrl.startsWith('chunks:')) {
            const cachedUrl = this.chunkObjectUrls.get(attemptKey);
            if (cachedUrl) {
              return await this.startAudioSrc(cachedUrl, false, false, track, reqId);
            }
            if (fromGesture && !this.isPrimed) {
              this.primeOnUserGesture();
            }
            try {
              const objectUrl = await this.resolveChunkedTrackUrl(track);
              if (reqId !== this.playRequestId) return 'superseded';
              return await this.startAudioSrc(objectUrl, false, false, track, reqId);
            } catch {
              if (reqId !== this.playRequestId) return 'superseded';
              this.isPlayingMusic = false;
              this.onPlaybackChangeCb?.(false);
              return 'error';
            }
          }

          const directUrl = normalizeMediaUrl(rawUrl, 'audio');
          const useProxyFirst =
            isGitHubMediaUrl(rawUrl) &&
            this.githubProxyPreferredUrls.has(directUrl) &&
            !directUrl.startsWith('/api/github-media');
          const initialUrl = useProxyFirst
            ? `/api/github-media?url=${encodeURIComponent(directUrl)}&kind=audio`
            : directUrl;

          const firstAttempt = await this.startAudioSrc(initialUrl, false, false, track, reqId);
          if (
            firstAttempt === 'error' &&
            reqId === this.playRequestId &&
            !useProxyFirst &&
            isGitHubMediaUrl(rawUrl) &&
            !directUrl.startsWith('/api/github-media')
          ) {
            this.githubProxyPreferredUrls.add(directUrl);
            const proxyUrl = `/api/github-media?url=${encodeURIComponent(directUrl)}&kind=audio`;
            return await this.startAudioSrc(proxyUrl, false, false, track, reqId);
          }
          return firstAttempt;
        }

        const synthUrl = this.getSynthWavUrl(track.synthPreset || 'rose_waltz');
        return await this.startAudioSrc(synthUrl, true, true, track, reqId);
      } finally {
        if (reqId === this.playRequestId) {
          this.activePlayPromise = null;
          this.activePlayKey = '';
          this.activePlayGestured = false;
        }
      }
    })();

    this.activePlayPromise = promise;
    return promise;
  }

  public async resumeOrPlayTrack(
    track: MusicTrack
  ): Promise<'playing' | 'blocked' | 'error' | 'superseded'> {
    const attemptKey = `${track.id}|${track.audioUrl}`;
    if (this.activePlayPromise && this.activePlayKey === attemptKey && this.activePlayGestured) {
      return this.activePlayPromise;
    }

    if (
      this.currentTrack &&
      this.currentTrack.id === track.id &&
      (this.currentTrack.audioUrl || '') === (track.audioUrl || '') &&
      this.audioEl &&
      !this.audioEl.error &&
      this.audioEl.networkState !== 3 &&
      this.audioEl.src &&
      this.audioEl.src !== this.tinySilentWavUrl &&
      !this.isPrimingAudio
    ) {
      this.ensureContext();
      this.currentTrack = track;
      const reqId = ++this.playRequestId;
      this.audioEl.volume = this.volume;
      try {
        await this.audioEl.play();
        if (reqId !== this.playRequestId) return 'superseded';
        this.isPrimed = true;
        this.isPlayingMusic = true;
        this.syncMediaSession(track, true);
        this.onPlaybackChangeCb?.(true);
        return 'playing';
      } catch (err) {
        if (reqId !== this.playRequestId) return 'superseded';
        const errName = (err as { name?: string })?.name || '';
        if (errName === 'NotAllowedError') {
          this.isPlayingMusic = false;
          this.onPlaybackChangeCb?.(false);
          return 'blocked';
        }
      }
    }
    return this.playTrack(track, true);
  }

  public pauseMusic() {
    this.playRequestId++;
    this.isPlayingMusic = false;
    if (this.audioEl) {
      this.isInternalTransition = true;
      try {
        this.audioEl.pause();
      } finally {
        this.isInternalTransition = false;
      }
    }
    this.syncMediaSession(this.currentTrack, false);
  }

  public stopMusic() {
    this.playRequestId++;
    this.isPlayingMusic = false;
    this.stopAudioOnly();
    this.syncMediaSession(null, false);
  }

  public async replayCurrentTrack(
    track?: MusicTrack
  ): Promise<'playing' | 'blocked' | 'error' | 'superseded'> {
    const target = track || this.currentTrack;
    if (!target) return 'error';
    if (
      this.audioEl &&
      this.currentTrack?.id === target.id &&
      (this.currentTrack.audioUrl || '') === (target.audioUrl || '') &&
      !this.audioEl.error &&
      this.audioEl.networkState !== 3 &&
      this.audioEl.src &&
      this.audioEl.src !== this.tinySilentWavUrl &&
      !this.isPrimingAudio
    ) {
      this.ensureContext();
      const reqId = ++this.playRequestId;
      this.audioEl.currentTime = 0;
      this.audioEl.volume = this.volume;
      try {
        await this.audioEl.play();
        if (reqId !== this.playRequestId) return 'superseded';
        this.isPrimed = true;
        this.isPlayingMusic = true;
        this.syncMediaSession(target, true);
        this.onPlaybackChangeCb?.(true);
        return 'playing';
      } catch (err) {
        if (reqId !== this.playRequestId) return 'superseded';
        const errName = (err as { name?: string })?.name || '';
        if (errName === 'NotAllowedError') {
          this.isPlayingMusic = false;
          this.onPlaybackChangeCb?.(false);
          return 'blocked';
        }
      }
    }
    return this.playTrack(target, false);
  }

  public resumeMusic(fallbackTrack?: MusicTrack) {
    if (this.currentTrack) {
      void this.resumeOrPlayTrack(this.currentTrack);
    } else if (fallbackTrack) {
      void this.playTrack(fallbackTrack);
    }
  }

  public isPlaying() {
    return this.isPlayingMusic;
  }
}

export const soundEngine = new SoundEngine();
