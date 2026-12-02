import 'dotenv/config';
import express from 'express';
import nodemailer from 'nodemailer';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_NOTIFY_EMAIL =
  process.env.ADMIN_NOTIFY_EMAIL || 'hminhthom203@gmail.com';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/notify-admin', async (req, res) => {
    const body = req.body as {
      type?: string;
      characterId?: string;
      characterName?: string;
      actorName?: string;
      message?: string;
    };

    const type = body?.type === 'comment' ? 'comment' : 'like';
    const characterId = String(body?.characterId || '').slice(0, 128).trim();
    const characterName = String(body?.characterName || '').slice(0, 80).trim();
    const actorName = String(body?.actorName || '').slice(0, 80).trim();
    const message = String(body?.message || '').slice(0, 600).trim();

    if (!characterName || !actorName || !message) {
      res.status(400).json({ emailed: false, status: 'invalid_payload' });
      return;
    }

    const smtpUser = process.env.SMTP_USER || '';
    const smtpPass = process.env.SMTP_PASS || '';

    if (!smtpUser || !smtpPass) {
      res.json({ emailed: false, status: 'not_configured' });
      return;
    }

    try {
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      const chatKind = characterName.toLowerCase().includes('ý tưởng')
        ? 'ý tưởng'
        : characterName.toLowerCase().includes('lời nhắn')
          ? 'lời nhắn'
          : 'góp ý';

      const subject =
        characterId === 'general'
          ? `[Ăn Kẹo Hong] Người dùng '${actorName}' đã gửi ${chatKind} cho bạn`
          : type === 'like'
            ? `[Ăn Kẹo Hong] Người dùng '${actorName}' đã thả tim cho nhân vật ${characterName}`
            : `[Ăn Kẹo Hong] Người dùng '${actorName}' đã gửi lời nhắn cho nhân vật ${characterName}`;

      await transporter.sendMail({
        from: `"Ăn Kẹo Hong" <${smtpUser}>`,
        to: ADMIN_NOTIFY_EMAIL,
        subject,
        text: `${subject}\n\nNội dung: ${message}\n\nXem tại: ${process.env.APP_URL || ''}`,
      });

      res.json({ emailed: true, status: 'sent' });
    } catch (err) {
      console.error('Failed to send admin Gmail notification:', err);
      res.status(500).json({ emailed: false, status: 'queued' });
    }
  });

  app.all('/api/drive-media', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const id = String(req.query.id || '').trim();
    const kind = req.query.kind === 'image' ? 'image' : 'audio';

    if (!/^[a-zA-Z0-9_-]{10,120}$/.test(id)) {
      res.status(400).json({ error: 'Invalid Google Drive file ID' });
      return;
    }

    const baseHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    };
    const rangeHeaders: Record<string, string> = { ...baseHeaders };
    if (typeof req.headers.range === 'string' && req.headers.range.trim()) {
      rangeHeaders.Range = req.headers.range;
    }

    const fetchDriveUrl = async (targetUrl: string, withRange = true) =>
      fetch(targetUrl, {
        headers: withRange ? rangeHeaders : baseHeaders,
        redirect: 'follow',
      });

    const inferAudioMimeFromHeaders = (ct: string, disp: string | null): string => {
      const lowerCt = ct.toLowerCase();
      if (lowerCt.startsWith('audio/')) return ct;
      const lowerDisp = (disp || '').toLowerCase();
      if (lowerDisp.includes('.m4a') || lowerDisp.includes('.mp4')) return 'audio/mp4';
      if (lowerDisp.includes('.wav')) return 'audio/wav';
      if (lowerDisp.includes('.ogg') || lowerDisp.includes('.oga')) return 'audio/ogg';
      if (lowerDisp.includes('.aac')) return 'audio/aac';
      if (lowerDisp.includes('.flac')) return 'audio/flac';
      if (lowerDisp.includes('.webm')) return 'audio/webm';
      if (lowerCt === 'video/mp4' || lowerCt === 'video/webm') return ct;
      return 'audio/mpeg';
    };

    try {
      let upstream =
        kind === 'audio'
          ? await fetchDriveUrl(
              `https://drive.usercontent.google.com/download?id=${encodeURIComponent(id)}&export=download&confirm=t`,
              true
            )
          : await fetchDriveUrl(
              `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
              true
            );
      let contentType = upstream.headers.get('content-type') || '';

      if (!upstream.ok || contentType.includes('text/html')) {
        void upstream.body?.cancel().catch(() => {});
        const ucRes = await fetchDriveUrl(
          `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
          false
        );
        const ucType = ucRes.headers.get('content-type') || '';

        if (ucRes.ok && !ucType.includes('text/html')) {
          upstream = ucRes;
          contentType = ucType;
        } else {
          const html = await ucRes.text();
          const confirmMatch =
            html.match(/name="confirm"\s+value="([^"]+)"/i) ||
            html.match(/value="([^"]+)"\s+name="confirm"/i) ||
            html.match(/[?&]confirm=([a-zA-Z0-9_-]+)/i);
          const uuidMatch =
            html.match(/name="uuid"\s+value="([^"]+)"/i) ||
            html.match(/value="([^"]+)"\s+name="uuid"/i);
          const atMatch =
            html.match(/name="at"\s+value="([^"]+)"/i) ||
            html.match(/value="([^"]+)"\s+name="at"/i);

          if (confirmMatch) {
            const confirmUrl = new URL('https://drive.usercontent.google.com/download');
            confirmUrl.searchParams.set('id', id);
            confirmUrl.searchParams.set('export', 'download');
            confirmUrl.searchParams.set('confirm', confirmMatch[1]);
            if (uuidMatch) confirmUrl.searchParams.set('uuid', uuidMatch[1]);
            if (atMatch) confirmUrl.searchParams.set('at', atMatch[1]);
            upstream = await fetchDriveUrl(confirmUrl.toString(), true);
            contentType = upstream.headers.get('content-type') || '';
          }

          if ((contentType.includes('text/html') || !upstream.ok) && kind === 'image') {
            upstream = await fetchDriveUrl(
              `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w1200`,
              true
            );
            contentType = upstream.headers.get('content-type') || '';
          }
        }
      }

      if (!upstream.ok || contentType.includes('text/html') || !upstream.body) {
        res.status(404).json({
          error:
            'Không thể tải tệp từ Google Drive. Hãy đảm bảo tệp được bật chia sẻ công khai (Bất kỳ ai có đường liên kết).',
        });
        return;
      }

      const contentDisposition = upstream.headers.get('content-disposition');
      const finalContentType =
        kind === 'audio'
          ? inferAudioMimeFromHeaders(contentType, contentDisposition)
          : contentType;

      res.status(upstream.status);
      if (finalContentType) res.setHeader('Content-Type', finalContentType);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.setHeader(
        'Accept-Ranges',
        upstream.headers.get('accept-ranges') || 'bytes'
      );
      res.setHeader('Cache-Control', 'public, max-age=3600');

      if (req.method === 'HEAD') {
        void upstream.body.cancel().catch(() => {});
        res.end();
        return;
      }

      const { Readable } = await import('stream');
      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      req.on('close', () => {
        if (!res.writableEnded) {
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      console.error('Drive media proxy error:', err);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Không thể kết nối tới Google Drive.' });
      }
    }
  });

  app.all('/api/github-media', async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.status(405).json({ error: 'Method not allowed' });
      return;
    }

    const rawTarget = String(req.query.url || '').trim();
    const kind = req.query.kind === 'image' ? 'image' : 'audio';

    let targetUrl: URL;
    try {
      targetUrl = new URL(rawTarget);
    } catch {
      res.status(400).json({ error: 'Invalid GitHub media URL' });
      return;
    }

    const host = targetUrl.hostname.toLowerCase();
    const isAllowedGitHubHost =
      host === 'github.com' ||
      host === 'www.github.com' ||
      host === 'raw.githubusercontent.com' ||
      host === 'media.githubusercontent.com' ||
      host === 'gist.githubusercontent.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com';

    if (targetUrl.protocol !== 'https:' || !isAllowedGitHubHost) {
      res.status(400).json({ error: 'Unsupported GitHub media host' });
      return;
    }

    let fetchUrlStr = targetUrl.toString();
    if (host === 'github.com' || host === 'www.github.com') {
      const match = targetUrl.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
      if (match) {
        const [, owner, repo, rest] = match;
        fetchUrlStr = `https://raw.githubusercontent.com/${owner}/${repo}/${rest}`;
      }
    }

    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    };
    if (typeof req.headers.range === 'string' && req.headers.range.trim()) {
      headers.Range = req.headers.range;
    }

    const inferGitHubAudioMime = (ct: string, urlStr: string): string => {
      const lowerCt = ct.toLowerCase();
      if (lowerCt.startsWith('audio/')) return ct;
      const lowerUrl = urlStr.toLowerCase().split('?')[0];
      if (lowerUrl.endsWith('.m4a') || lowerUrl.endsWith('.mp4')) return 'audio/mp4';
      if (lowerUrl.endsWith('.wav')) return 'audio/wav';
      if (lowerUrl.endsWith('.ogg') || lowerUrl.endsWith('.oga')) return 'audio/ogg';
      if (lowerUrl.endsWith('.aac')) return 'audio/aac';
      if (lowerUrl.endsWith('.flac')) return 'audio/flac';
      if (lowerUrl.endsWith('.webm')) return 'audio/webm';
      if (lowerCt === 'video/mp4' || lowerCt === 'video/webm') return ct;
      return 'audio/mpeg';
    };

    try {
      const upstream = await fetch(fetchUrlStr, {
        headers,
        redirect: 'follow',
      });
      const contentType = upstream.headers.get('content-type') || '';

      if (!upstream.ok || contentType.includes('text/html') || !upstream.body) {
        void upstream.body?.cancel().catch(() => {});
        res.status(404).json({
          error:
            'Không thể tải tệp từ GitHub. Hãy kiểm tra tệp ở kho công khai (public repo) và đúng đường dẫn.',
        });
        return;
      }

      const finalContentType =
        kind === 'audio'
          ? inferGitHubAudioMime(contentType, upstream.url || fetchUrlStr)
          : contentType;

      res.status(upstream.status);
      if (finalContentType) res.setHeader('Content-Type', finalContentType);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      res.setHeader(
        'Accept-Ranges',
        upstream.headers.get('accept-ranges') || 'bytes'
      );
      res.setHeader('Cache-Control', 'public, max-age=3600');

      if (req.method === 'HEAD') {
        void upstream.body.cancel().catch(() => {});
        res.end();
        return;
      }

      const { Readable } = await import('stream');
      const nodeStream = Readable.fromWeb(
        upstream.body as unknown as import('stream/web').ReadableStream
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      req.on('close', () => {
        if (!res.writableEnded) {
          nodeStream.destroy();
        }
      });
      nodeStream.pipe(res);
    } catch (err) {
      console.error('GitHub media proxy error:', err);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Không thể kết nối tới GitHub.' });
      }
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
