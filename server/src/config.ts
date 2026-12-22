import dotenv from 'dotenv';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

// Load .env from project root if present
dotenv.config({ path: path.join(rootDir, '.env') });

const rawDataDir = process.env.DATA_DIR || '../data';
export const DATA_DIR = path.isAbsolute(rawDataDir)
  ? rawDataDir
  : path.resolve(path.join(rootDir, 'server'), rawDataDir);

export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const DB_PATH = path.join(DATA_DIR, 'chattiamo.sqlite');
export const CLIENT_DIST_DIR = path.join(rootDir, 'client', 'dist');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  trustProxy: process.env.TRUST_PROXY === 'true',
  sessionSecret: process.env.SESSION_SECRET || 'dev-local-secret-chattiamo-2026',
  maxUploadBytes: (parseInt(process.env.MAX_UPLOAD_MB || '10', 10) || 10) * 1024 * 1024,
  adminBootstrap: {
    username: (process.env.ADMIN_USERNAME || 'admin').toLowerCase().trim(),
    password: process.env.ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url'),
    displayName: process.env.ADMIN_DISPLAY_NAME || 'Amministratore',
  },
};
