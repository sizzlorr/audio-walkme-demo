import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { PlaywrightCrmController, closeSharedBrowser } from './crm/browser.js';
import { SessionManager } from './session.js';
import type { CrmController, VoiceSession } from './types.js';
import { isAllowedWsOrigin } from './utils/validation.js';
import { GeminiLiveSession } from './voice/gemini-live.js';

const SESSION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function resolvePublicDir(explicitDir?: string): string {
  if (explicitDir) return explicitDir;
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, 'public'),
    path.resolve(currentDir, '../src/public'),
    path.resolve(process.cwd(), 'src/public'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export interface AppServerOptions {
  host?: string;
  port?: number;
  maxSessions?: number;
  idleTimeoutMs?: number;
  publicDir?: string;
  createCrm?: () => CrmController;
  createVoice?: () => VoiceSession;
}

export interface RunningAppServer {
  host: string;
  port: number;
  sessionManager: SessionManager;
  close: () => Promise<void>;
}

export async function createAppServer(options: AppServerOptions = {}): Promise<RunningAppServer> {
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const requestedPort = options.port ?? Number(process.env.PORT ?? 3000);
  const maxSessions = options.maxSessions ?? Number(process.env.MAX_SESSIONS ?? 1);
  const publicDir = resolvePublicDir(options.publicDir);
  const usedDefaultCrm = !options.createCrm;

  const sessionManager = new SessionManager({
    maxSessions,
    idleTimeoutMs: options.idleTimeoutMs,
    createCrm: options.createCrm ?? (() => new PlaywrightCrmController()),
    createVoice: options.createVoice ?? (() => new GeminiLiveSession()),
  });

  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeSessions: sessionManager.size, maxSessions });
  });

  if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(requestedPort, host, () => {
      httpServer.off('error', reject);
      resolve();
    });
  });

  const actualPort = (httpServer.address() as AddressInfo).port;

  httpServer.on('upgrade', (req, socket, head) => {
    if (!isAllowedWsOrigin(req.headers.origin, actualPort, host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${host}:${actualPort}`);
    const pathname = parsedUrl.pathname;
    if (pathname !== '/ws/voice' && pathname !== '/ws/screen') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const rawSessionId = parsedUrl.searchParams.get('sessionId') ?? 'default';
    if (!SESSION_ID_RE.test(rawSessionId)) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const session = sessionManager.getOrCreate(rawSessionId);
    if (!session) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      if (pathname === '/ws/voice') {
        session.attachVoiceSocket(ws);
      } else {
        session.attachScreenSocket(ws);
      }
    });
  });

  return {
    host,
    port: actualPort,
    sessionManager,
    close: async () => {
      await sessionManager.disposeAll();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      if (usedDefaultCrm) {
        await closeSharedBrowser();
      }
    },
  };
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  createAppServer()
    .then((running) => {
      console.log(`EspoCRM Voice Agent listening at http://${running.host}:${running.port}`);
      const shutdown = () => {
        void running.close().finally(() => process.exit(0));
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
