import { DatabaseSync } from 'node:sqlite';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { DB_PATH, config } from './config.js';

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('super_admin', 'member')),
      avatar_color TEXT NOT NULL DEFAULT '#6366f1',
      must_change_password INTEGER NOT NULL DEFAULT 0,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      suspended_until TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      is_protected INTEGER NOT NULL DEFAULT 0,
      allow_dm INTEGER NOT NULL DEFAULT 1,
      allow_external_links INTEGER NOT NULL DEFAULT 1,
      word_filter_enabled INTEGER NOT NULL DEFAULT 0,
      quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
      quiet_hours_start TEXT NOT NULL DEFAULT '21:00',
      quiet_hours_end TEXT NOT NULL DEFAULT '07:30',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_members (
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (workspace_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      type TEXT NOT NULL DEFAULT 'public' CHECK (type IN ('public', 'private', 'dm')),
      is_locked INTEGER NOT NULL DEFAULT 0,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS channel_members (
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      PRIMARY KEY (channel_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL DEFAULT '',
      reply_to_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      attachment_url TEXT,
      attachment_type TEXT CHECK (attachment_type IN ('image', 'audio', 'file') OR attachment_type IS NULL),
      attachment_name TEXT,
      is_edited INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_messages_channel_created ON messages(channel_id, created_at);

    CREATE TABLE IF NOT EXISTS message_reactions (
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
      reported_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      reason TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS banned_words (
      id TEXT PRIMARY KEY,
      workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
      word TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe migration for existing databases: add is_locked to channels if missing
  const channelCols = db.prepare('PRAGMA table_info(channels)').all() as Array<{ name: string }>;
  if (!channelCols.some((c) => c.name === 'is_locked')) {
    db.exec('ALTER TABLE channels ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0;');
  }

  bootstrapInitialData();
}

function bootstrapInitialData() {
  const adminExists = db
    .prepare("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1")
    .get();

  if (adminExists) return;

  const adminId = crypto.randomUUID();
  const passwordHash = bcrypt.hashSync(config.adminBootstrap.password, 10);

  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, avatar_color, must_change_password)
     VALUES (?, ?, ?, ?, 'super_admin', '#4f46e5', 0)`
  ).run(
    adminId,
    config.adminBootstrap.username,
    config.adminBootstrap.displayName,
    passwordHash
  );

  // Create two starter workspaces: one protected (for daughter & friends), one standard (for work team)
  const kidsWsId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO workspaces (id, name, slug, description, is_protected, allow_dm, allow_external_links, word_filter_enabled, quiet_hours_enabled)
     VALUES (?, 'Amiche', 'amiche', 'Spazio sicuro e moderato per la classe', 1, 1, 0, 1, 0)`
  ).run(kidsWsId);

  const workWsId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO workspaces (id, name, slug, description, is_protected, allow_dm, allow_external_links, word_filter_enabled, quiet_hours_enabled)
     VALUES (?, 'Team Lavoro', 'team-lavoro', 'Canale di comunicazione professionale', 0, 1, 1, 0, 0)`
  ).run(workWsId);

  db.prepare(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'admin')`
  ).run(kidsWsId, adminId);
  db.prepare(
    `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, 'admin')`
  ).run(workWsId, adminId);

  // Default #generale channels
  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, created_by)
     VALUES (?, ?, 'generale', 'Canale principale del gruppo', 'public', ?)`
  ).run(crypto.randomUUID(), kidsWsId, adminId);

  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, created_by)
     VALUES (?, ?, 'generale', 'Discussioni generali del team', 'public', ?)`
  ).run(crypto.randomUUID(), workWsId, adminId);

  logAudit(adminId, 'system:bootstrap', 'system', null, 'Initial admin and starter workspaces created');
  console.log(
    `[Chattiamo] Bootstrap completato. Admin iniziale: "${config.adminBootstrap.username}" (usa la password in .env)`
  );
}

export function logAudit(
  actorId: string | null,
  action: string,
  targetType: string | null = null,
  targetId: string | null = null,
  details: string | null = null
) {
  db.prepare(
    `INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), actorId, action, targetType, targetId, details);
}
