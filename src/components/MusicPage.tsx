import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Play, Pause, Volume2, VolumeX, Music2, Disc3, Shuffle, SkipForward, AlertCircle } from 'lucide-react';
import { MusicTrack, RepeatMode } from '../types';
import { soundEngine } from '../utils/soundEngine';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const CircularRepeatIcon: React.FC<{ showOne?: boolean; className?: string }> = ({
  showOne = false,
  className = 'h-4 w-4 shrink-0',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    className={className}
  >
    <path d="M 4.6 10.2 A 7.8 7.8 0 0 1 18.8 8.2" />
    <path d="M 19.4 5.3 L 19.0 8.5 L 15.8 8.1" />
    <path d="M 19.4 13.8 A 7.8 7.8 0 0 1 5.2 15.8" />
    <path d="M 4.6 18.7 L 5.0 15.5 L 8.2 15.9" />
    {showOne && (
      <>
        <path d="M 10.8 10.5 L 12.2 9.2 L 12.2 14.9" strokeWidth="1.9" />
        <path d="M 10.7 14.9 L 13.7 14.9" strokeWidth="1.9" />
      </>
    )}
  </svg>
);

interface MusicPageProps {
  tracks: MusicTrack[];
  currentTrackId: string;
  isPlaying: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  sfxEnabled: boolean;
  musicError?: string | null;
  onSelectTrack: (track: MusicTrack) => void;
  onTogglePlay: () => void;
  onNextTrack: () => void;
  onToggleShuffle: () => void;
  onCycleRepeatMode: () => void;
  onToggleSfx: () => void;
  onPlayHoverSound: () => void;
}

export const MusicPage: React.FC<MusicPageProps> = ({
  tracks,
  currentTrackId,
  isPlaying,
  isShuffle,
  repeatMode,
  sfxEnabled,
  musicError,
  onSelectTrack,
  onTogglePlay,
  onNextTrack,
  onToggleShuffle,
  onCycleRepeatMode,
  onToggleSfx,
  onPlayHoverSound,
}) => {
  const activeTrack = tracks.find((t) => t.id === currentTrackId) || tracks[0];
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  useEffect(() => {
    const unsub = soundEngine.onTimeUpdate((cur, dur) => {
      setCurrentTime(cur);
      setDuration(dur);
    });
    return () => unsub();
  }, []);

  const repeatLabel =
    repeatMode === 'one'
      ? 'Lặp 1 bài'
      : repeatMode === 'all'
        ? 'Phát lại'
        : 'Tắt lặp';

  const repeatTitle =
    repeatMode === 'one'
      ? 'Phát lại 1 bài: Lặp lại liên tục bài đang phát (bấm để tắt phát lại)'
      : repeatMode === 'all'
        ? isShuffle
          ? 'Phát lại toàn bộ + Ngẫu nhiên: Tự động phát ngẫu nhiên liên tục không dừng (bấm để chuyển sang phát lại 1 bài)'
          : 'Phát lại toàn bộ: Phát hết danh sách sẽ lặp lại từ đầu (bấm để chuyển sang phát lại 1 bài)'
        : 'Đang tắt phát lại: Dừng sau khi hết danh sách (bấm để bật phát lại toàn bộ)';

  const repeatActive = repeatMode !== 'off';

  const statusSuffix =
    repeatMode === 'one'
      ? ' • Lặp 1 bài'
      : repeatMode === 'all' && isShuffle
        ? ' • Phát lại ngẫu nhiên'
        : repeatMode === 'all'
          ? ' • Lặp toàn bộ'
          : '';

  const secondaryBtnClass = (active: boolean) =>
    `inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border px-2.5 py-2 text-[11px] font-semibold transition-all sm:px-3.5 sm:text-xs ${
      active
        ? 'border-[#FFF0F5]/85 bg-[#E2A6BA] text-[#3A071F] shadow-sm hover:bg-[#eab8c8]'
        : 'border-[#E2A6BA]/35 bg-[#FFF0F5]/10 text-[#FFF0F5]/85 hover:bg-[#FFF0F5]/20'
    }`;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.16, ease: 'easeOut' }}
      className="mx-auto w-full max-w-4xl px-4 pb-28 sm:px-6"
    >
      <div className="mb-8 text-center">
        <h1
          className="font-artistic mb-2 text-4xl font-bold tracking-wide text-[#9A3B12] sm:text-6xl"
          style={{
            textWrap: 'balance',
            textShadow:
              '0 2px 14px rgba(255, 255, 255, 0.98), 0 0 24px rgba(255, 240, 245, 0.95), 0 2px 4px rgba(154, 59, 18, 0.2)',
          }}
        >
          Hộp Nhạc
        </h1>
        <p className="inline-block rounded-full border border-[#B65A7C]/25 bg-white/80 px-5 py-1 text-xs font-semibold text-[#5E1131] shadow-sm backdrop-blur-sm sm:text-sm">
          Hộp Nhạc Của Kẹo
        </p>
      </div>

      {/* Now Playing Showcase */}
      {activeTrack && (
        <div className="mb-8 flex w-full flex-col gap-5 overflow-hidden rounded-3xl border border-[#B65A7C]/25 bg-gradient-to-br from-[#6F1F3B] to-[#3A071F] p-5 text-[#FFF0F5] shadow-[0_20px_50px_-15px_rgba(58,7,31,0.45)] sm:p-7">
          {/* Track info — strictly left-aligned and wraps safely inside card */}
          <div className="flex w-full min-w-0 items-start gap-4 text-left">
            <div
              className={`mt-0.5 flex h-14 w-14 shrink-0 items-center justify-center rounded-full border border-[#E2A6BA]/40 bg-[#FFF0F5]/10 sm:h-16 sm:w-16 ${
                isPlaying ? 'animate-spin' : ''
              }`}
              style={{ animationDuration: '9s' }}
            >
              <Disc3 className="h-7 w-7 text-[#E2A6BA] sm:h-8 sm:w-8" />
            </div>
            <div className="min-w-0 flex-1 text-left">
              <p className="text-xs font-medium text-[#E2A6BA]">
                {isPlaying ? 'Đang phát' : 'Đang tạm dừng'}
                {statusSuffix}
              </p>
              <h2 className="font-cute mt-0.5 w-full break-words [overflow-wrap:anywhere] text-left text-lg leading-snug font-bold text-[#FFF0F5] sm:text-xl">
                {activeTrack.title}
              </h2>
              {Boolean(activeTrack.artist && activeTrack.artist.trim()) && (
                <p className="mt-1 w-full break-words [overflow-wrap:anywhere] text-left text-xs text-[#E2A6BA]/85">
                  {activeTrack.artist}
                </p>
              )}
            </div>
          </div>

          {/* 2-Row Uniform Control Grid */}
          <div className="flex w-full flex-col gap-2.5">
            {/* Row 1: Primary Play/Pause & Next */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-music-control="true"
                onClick={onTogglePlay}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-full border border-[#FFF0F5] bg-[#FFF0F5] px-4 py-2 text-sm font-bold text-[#3A071F] shadow-sm transition-transform hover:scale-[1.01] hover:bg-white"
              >
                {isPlaying ? <Pause className="h-4 w-4 shrink-0" /> : <Play className="h-4 w-4 shrink-0" />}
                <span className="whitespace-nowrap">{isPlaying ? 'Tạm dừng' : 'Phát nhạc'}</span>
              </button>

              <button
                type="button"
                data-music-control="true"
                onClick={onNextTrack}
                disabled={tracks.length === 0}
                className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-full border border-[#E2A6BA]/55 bg-[#FFF0F5]/16 px-4 py-2 text-sm font-semibold text-[#FFF0F5] transition-colors hover:bg-[#FFF0F5]/25 disabled:opacity-50"
              >
                <SkipForward className="h-4 w-4 shrink-0" />
                <span className="whitespace-nowrap">Bài tiếp</span>
              </button>
            </div>

            {/* Row 2: Shuffle, Repeat, Touch SFX */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                data-music-control="true"
                onClick={onToggleShuffle}
                aria-pressed={isShuffle}
                title={isShuffle ? 'Ngẫu nhiên: Đang bật' : 'Ngẫu nhiên: Đang tắt'}
                className={secondaryBtnClass(isShuffle)}
              >
                <Shuffle className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span className="whitespace-nowrap">Ngẫu nhiên</span>
              </button>

              <button
                type="button"
                data-music-control="true"
                onClick={onCycleRepeatMode}
                aria-pressed={repeatActive}
                title={repeatTitle}
                aria-label={repeatTitle}
                className={secondaryBtnClass(repeatActive)}
              >
                <CircularRepeatIcon
                  showOne={repeatMode === 'one'}
                  className="h-4 w-4 shrink-0 sm:h-[18px] sm:w-[18px]"
                />
                <span className="whitespace-nowrap">{repeatLabel}</span>
              </button>

              <button
                type="button"
                data-music-control="true"
                onClick={onToggleSfx}
                aria-pressed={sfxEnabled}
                title={sfxEnabled ? 'Âm chạm: Đang bật' : 'Âm chạm: Đang tắt'}
                className={secondaryBtnClass(sfxEnabled)}
              >
                {sfxEnabled ? (
                  <Volume2 className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                ) : (
                  <VolumeX className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                )}
                <span className="whitespace-nowrap">Âm chạm</span>
              </button>
            </div>
          </div>

          {musicError && (
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#FFE4E6]/35 bg-[#3A071F]/70 px-4 py-3 text-xs text-[#FFE4E6]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#FDA4AF]" />
              <p className="leading-relaxed">{musicError}</p>
            </div>
          )}

          {/* Thanh kéo thời gian cho nhạc (Seek Bar) */}
          <div className="w-full rounded-2xl bg-black/15 px-4 py-2.5 backdrop-blur-sm">
            <div className="flex items-center gap-3">
              <span className="min-w-[34px] text-[11px] font-bold text-[#E2A6BA] tabular-nums">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                data-music-control="true"
                min={0}
                max={duration > 0 ? duration : 100}
                step={0.5}
                value={duration > 0 ? currentTime : 0}
                disabled={duration <= 0}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setCurrentTime(val);
                  soundEngine.seek(val);
                }}
                aria-label="Thanh kéo thời gian bài nhạc"
                className="h-2 w-full cursor-pointer accent-[#E2A6BA] disabled:opacity-30"
              />
              <span className="min-w-[34px] text-right text-[11px] font-bold text-[#E2A6BA] tabular-nums">
                {duration > 0 ? formatTime(duration) : activeTrack.durationLabel || '0:00'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Playlist */}
      {tracks.length === 0 ? (
        <div className="rounded-3xl border border-[#B65A7C]/20 bg-white/60 p-8 text-center text-sm text-[#6F1F3B]">
          Chưa có bản nhạc nào trong danh sách.
        </div>
      ) : (
        <ul className="space-y-3">
          {tracks.map((track, idx) => {
            const selected = track.id === activeTrack?.id;
            return (
              <li key={track.id}>
                <button
                  type="button"
                  data-music-control="true"
                  onClick={() => onSelectTrack(track)}
                  onPointerEnter={onPlayHoverSound}
                  className={`flex w-full cursor-pointer items-center justify-between gap-4 overflow-hidden rounded-2xl border px-5 py-4 text-left transition-all duration-200 ${
                    selected
                      ? 'border-[#6F1F3B]/50 bg-white/95 shadow-sm'
                      : 'border-[#B65A7C]/20 bg-[#FFF0F5]/80 hover:bg-white/90'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#E2A6BA]/35 text-xs font-bold text-[#3A071F] tabular-nums">
                      {selected && isPlaying ? (
                        <Music2 className="h-4 w-4 text-[#6F1F3B]" />
                      ) : (
                        String(idx + 1).padStart(2, '0')
                      )}
                    </span>
                    <div className="min-w-0 flex-1 text-left">
                      <p className="break-words [overflow-wrap:anywhere] font-semibold text-[#3A071F]">
                        {track.title}
                      </p>
                      {Boolean(track.artist && track.artist.trim()) && (
                        <p className="mt-0.5 break-words [overflow-wrap:anywhere] text-xs text-[#6F1F3B]/80">
                          {track.artist}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 text-xs font-semibold text-[#B65A7C]">
                    {selected && isPlaying ? 'Đang phát' : track.durationLabel}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </motion.div>
  );
};
