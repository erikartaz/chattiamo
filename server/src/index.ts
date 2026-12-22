import http from 'node:http';
import fs from 'node:fs';
import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { config, UPLOADS_DIR, CLIENT_DIST_DIR } from './config.js';
import { initDatabase } from './db.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { adminRouter } from './routes/admin.js';
import { setupWebSocket } from './ws.js';

initDatabase();

const app = express();

if (config.trustProxy) {
  app.set('trust proxy', 1);
}

app.use(
  cors({
    origin: true,
    credentials: true,
  })
);
app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));

// Healthcheck endpoint for Proxmox / Caddy monitoring
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'chattiamo', env: config.nodeEnv });
});

app.use('/api/auth', authRouter);
app.use('/api/admin', adminRouter);
app.use('/api', chatRouter);

// Serve uploaded media files
app.use('/uploads', express.static(UPLOADS_DIR));

// In production (e.g., Proxmox container), serve built frontend from client/dist
if (fs.existsSync(CLIENT_DIST_DIR)) {
  app.use(express.static(CLIENT_DIST_DIR));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads') || req.path.startsWith('/ws')) {
      next();
      return;
    }
    res.sendFile('index.html', { root: CLIENT_DIST_DIR });
  });
}

const server = http.createServer(app);
setupWebSocket(server);

server.listen(config.port, () => {
  console.log(`[Chattiamo] Server avviato su http://localhost:${config.port}`);
});
