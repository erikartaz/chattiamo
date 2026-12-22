import { Router } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { db, logAudit } from '../db.js';
import { AuthRequest, requireAuth, requireSuperAdmin } from '../auth.js';
import { DB_PATH, UPLOADS_DIR } from '../config.js';
import { broadcastToWorkspace, refreshUserWorkspaces } from '../ws.js';

export const adminRouter = Router();
adminRouter.use(requireAuth, requireSuperAdmin);

const AVATAR_COLORS = [
  '#4f46e5',
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#ec4899',
  '#8b5cf6',
  '#14b8a6',
  '#f43f5e',
];

function getDirSizeBytes(dirPath: string): number {
  let total = 0;
  if (!fs.existsSync(dirPath)) return 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isFile()) {
      total += fs.statSync(full).size;
    } else if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    }
  }
  return total;
}

adminRouter.get('/users', (_req, res) => {
  const users = db
    .prepare(
      `SELECT id, username, display_name, role, avatar_color, must_change_password,
              is_suspended, suspended_until, created_at
       FROM users ORDER BY created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const memberships = db
    .prepare('SELECT workspace_id, user_id FROM workspace_members')
    .all() as Array<{ workspace_id: string; user_id: string }>;

  const wsByUser = new Map<string, string[]>();
  for (const m of memberships) {
    const arr = wsByUser.get(m.user_id) || [];
    arr.push(m.workspace_id);
    wsByUser.set(m.user_id, arr);
  }

  res.json({
    users: users.map((u) => ({
      ...u,
      workspaceIds: wsByUser.get(u.id as string) || [],
    })),
  });
});

adminRouter.post('/users', (req: AuthRequest, res) => {
  const { username, displayName, password, role, workspaceIds, mustChangePassword } = req.body as {
    username?: string;
    displayName?: string;
    password?: string;
    role?: 'super_admin' | 'member';
    workspaceIds?: string[];
    mustChangePassword?: boolean;
  };

  if (!username || !displayName || !password || password.length < 6) {
    res.status(400).json({
      error: 'Username, nome visualizzato e password (min 6 caratteri) sono obbligatori',
    });
    return;
  }

  const normalized = username.toLowerCase().trim().replace(/[^a-z0-9._-]/g, '');
  if (normalized.length < 2) {
    res.status(400).json({ error: 'Username non valido (min 2 caratteri alfanumerici)' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(normalized);
  if (existing) {
    res.status(409).json({ error: 'Questo username esiste già' });
    return;
  }

  const id = crypto.randomUUID();
  const hash = bcrypt.hashSync(password, 10);
  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const userRole = role === 'super_admin' ? 'super_admin' : 'member';

  db.prepare(
    `INSERT INTO users (id, username, display_name, password_hash, role, avatar_color, must_change_password)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    normalized,
    displayName.trim(),
    hash,
    userRole,
    color,
    mustChangePassword === false ? 0 : 1
  );

  if (Array.isArray(workspaceIds)) {
    const insertMem = db.prepare(
      'INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)'
    );
    for (const wsId of workspaceIds) {
      insertMem.run(wsId, id, userRole === 'super_admin' ? 'admin' : 'member');
    }
  }

  logAudit(req.user!.id, 'admin:create_user', 'user', id, `Creato utente ${normalized}`);
  res.status(201).json({ id, username: normalized });
});

adminRouter.patch('/users/:id', (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const { displayName, isSuspended, workspaceIds } = req.body as {
    displayName?: string;
    isSuspended?: boolean;
    workspaceIds?: string[];
  };

  if (id === req.user!.id && isSuspended === true) {
    res.status(400).json({ error: 'Non puoi sospendere te stesso' });
    return;
  }

  if (displayName !== undefined) {
    db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName.trim(), id);
  }
  if (isSuspended !== undefined) {
    db.prepare('UPDATE users SET is_suspended = ?, suspended_until = NULL WHERE id = ?').run(
      isSuspended ? 1 : 0,
      id
    );
    logAudit(
      req.user!.id,
      isSuspended ? 'admin:suspend_user' : 'admin:unsuspend_user',
      'user',
      id
    );
  }
  if (Array.isArray(workspaceIds)) {
    db.prepare('DELETE FROM workspace_members WHERE user_id = ?').run(id);
    const insertMem = db.prepare(
      'INSERT OR IGNORE INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)'
    );
    for (const wsId of workspaceIds) {
      insertMem.run(wsId, id, 'member');
    }
    refreshUserWorkspaces(id);
  }

  res.json({ ok: true });
});

adminRouter.post('/users/:id/reset-password', (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const { newPassword } = req.body as { newPassword?: string };
  if (!newPassword || newPassword.length < 6) {
    res.status(400).json({ error: 'La password deve avere almeno 6 caratteri' });
    return;
  }

  const hash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(
    hash,
    id
  );
  logAudit(req.user!.id, 'admin:reset_password', 'user', id, 'Reset password admin');
  res.json({ ok: true });
});

adminRouter.delete('/users/:id', (req: AuthRequest, res) => {
  const id = String(req.params.id);
  if (id === req.user!.id) {
    res.status(400).json({ error: 'Non puoi eliminare il tuo account admin' });
    return;
  }
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  logAudit(req.user!.id, 'admin:delete_user', 'user', id);
  res.json({ ok: true });
});

adminRouter.get('/workspaces', (_req, res) => {
  const workspaces = db.prepare('SELECT * FROM workspaces ORDER BY created_at ASC').all() as Array<
    Record<string, unknown>
  >;
  const channels = db
    .prepare(
      "SELECT id, workspace_id, name, description, type, is_locked FROM channels WHERE type != 'dm'"
    )
    .all() as Array<{
    id: string;
    workspace_id: string;
    name: string;
    description: string;
    type: string;
    is_locked: number;
  }>;

  res.json({
    workspaces: workspaces.map((w) => ({
      ...w,
      channels: channels.filter((c) => c.workspace_id === w.id),
    })),
  });
});

adminRouter.post('/workspaces', (req: AuthRequest, res) => {
  const { name, description, isProtected, allowDm, allowExternalLinks, wordFilterEnabled } =
    req.body as {
      name?: string;
      description?: string;
      isProtected?: boolean;
      allowDm?: boolean;
      allowExternalLinks?: boolean;
      wordFilterEnabled?: boolean;
    };

  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Nome workspace obbligatorio' });
    return;
  }

  const id = crypto.randomUUID();
  const slug =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') +
    '-' +
    id.slice(0, 4);

  db.prepare(
    `INSERT INTO workspaces (id, name, slug, description, is_protected, allow_dm, allow_external_links, word_filter_enabled)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    name.trim(),
    slug,
    (description || '').trim(),
    isProtected ? 1 : 0,
    allowDm === false ? 0 : 1,
    allowExternalLinks === false ? 0 : 1,
    wordFilterEnabled ? 1 : 0
  );

  // Add creator admin as member and create #generale
  db.prepare('INSERT INTO workspace_members (workspace_id, user_id, role) VALUES (?, ?, ?)').run(
    id,
    req.user!.id,
    'admin'
  );
  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, created_by)
     VALUES (?, ?, 'generale', 'Canale principale', 'public', ?)`
  ).run(crypto.randomUUID(), id, req.user!.id);

  refreshUserWorkspaces(req.user!.id);
  logAudit(req.user!.id, 'admin:create_workspace', 'workspace', id, name.trim());
  res.status(201).json({ id });
});

adminRouter.patch('/workspaces/:id', (req: AuthRequest, res) => {
  const id = String(req.params.id);
  const {
    name,
    description,
    is_protected,
    allow_dm,
    allow_external_links,
    word_filter_enabled,
    quiet_hours_enabled,
    quiet_hours_start,
    quiet_hours_end,
  } = req.body as Record<string, unknown>;

  const existing = db.prepare('SELECT * FROM workspaces WHERE id = ?').get(id) as
    | Record<string, string | number | null>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Workspace non trovato' });
    return;
  }

  db.prepare(
    `UPDATE workspaces SET
       name = ?,
       description = ?,
       is_protected = ?,
       allow_dm = ?,
       allow_external_links = ?,
       word_filter_enabled = ?,
       quiet_hours_enabled = ?,
       quiet_hours_start = ?,
       quiet_hours_end = ?
     WHERE id = ?`
  ).run(
    typeof name === 'string' ? name.trim() : existing.name,
    typeof description === 'string' ? description.trim() : existing.description,
    typeof is_protected === 'boolean' || typeof is_protected === 'number'
      ? Number(Boolean(is_protected))
      : existing.is_protected,
    typeof allow_dm === 'boolean' || typeof allow_dm === 'number'
      ? Number(Boolean(allow_dm))
      : existing.allow_dm,
    typeof allow_external_links === 'boolean' || typeof allow_external_links === 'number'
      ? Number(Boolean(allow_external_links))
      : existing.allow_external_links,
    typeof word_filter_enabled === 'boolean' || typeof word_filter_enabled === 'number'
      ? Number(Boolean(word_filter_enabled))
      : existing.word_filter_enabled,
    typeof quiet_hours_enabled === 'boolean' || typeof quiet_hours_enabled === 'number'
      ? Number(Boolean(quiet_hours_enabled))
      : existing.quiet_hours_enabled,
    typeof quiet_hours_start === 'string' ? quiet_hours_start : existing.quiet_hours_start,
    typeof quiet_hours_end === 'string' ? quiet_hours_end : existing.quiet_hours_end,
    id
  );

  logAudit(req.user!.id, 'admin:update_workspace', 'workspace', id);
  res.json({ ok: true });
});

adminRouter.post('/workspaces/:id/channels', (req: AuthRequest, res) => {
  const wsId = String(req.params.id);
  const { name, description } = req.body as { name?: string; description?: string };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Nome canale obbligatorio' });
    return;
  }

  const cleanName = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]/g, '-');
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, is_locked, created_by)
     VALUES (?, ?, ?, ?, 'public', 0, ?)`
  ).run(id, wsId, cleanName, (description || '').trim(), req.user!.id);

  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
  logAudit(req.user!.id, 'admin:create_channel', 'channel', id, `#${cleanName}`);
  broadcastToWorkspace(wsId, 'channel:created', { workspaceId: wsId, channel });
  res.status(201).json({ id, name: cleanName });
});

adminRouter.patch('/channels/:channelId', (req: AuthRequest, res) => {
  const channelId = String(req.params.channelId);
  const { is_locked } = req.body as { is_locked?: boolean | number };
  const existing = db
    .prepare('SELECT * FROM channels WHERE id = ?')
    .get(channelId) as { id: string; workspace_id: string; is_locked: number } | undefined;

  if (!existing) {
    res.status(404).json({ error: 'Canale non trovato' });
    return;
  }

  const nextLocked =
    typeof is_locked === 'boolean' || typeof is_locked === 'number'
      ? Number(Boolean(is_locked))
      : existing.is_locked
      ? 0
      : 1;

  db.prepare('UPDATE channels SET is_locked = ? WHERE id = ?').run(nextLocked, channelId);
  const updated = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
  logAudit(
    req.user!.id,
    nextLocked ? 'admin:lock_channel' : 'admin:unlock_channel',
    'channel',
    channelId
  );
  broadcastToWorkspace(existing.workspace_id, 'channel:updated', {
    workspaceId: existing.workspace_id,
    channel: updated,
  });
  res.json({ ok: true, is_locked: nextLocked });
});

adminRouter.delete('/channels/:channelId', (req: AuthRequest, res) => {
  const channelId = String(req.params.channelId);
  const existing = db
    .prepare('SELECT workspace_id FROM channels WHERE id = ?')
    .get(channelId) as { workspace_id: string } | undefined;
  db.prepare('DELETE FROM channels WHERE id = ?').run(channelId);
  logAudit(req.user!.id, 'admin:delete_channel', 'channel', channelId);
  if (existing) {
    broadcastToWorkspace(existing.workspace_id, 'channel:deleted', {
      workspaceId: existing.workspace_id,
      channelId,
    });
  }
  res.json({ ok: true });
});

adminRouter.get('/reports', (_req, res) => {
  const reports = db
    .prepare(
      `SELECT r.*, m.content as message_content, m.user_id as author_id, m.is_deleted,
              au.username as author_username, au.display_name as author_display_name,
              ru.display_name as reporter_name, w.name as workspace_name
       FROM reports r
       JOIN messages m ON m.id = r.message_id
       JOIN users au ON au.id = m.user_id
       JOIN users ru ON ru.id = r.reported_by
       JOIN workspaces w ON w.id = r.workspace_id
       ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC`
    )
    .all();

  res.json({ reports });
});

adminRouter.patch('/reports/:id', (req: AuthRequest, res) => {
  const reportId = String(req.params.id);
  const { action } = req.body as { action?: 'dismiss' | 'delete_message' | 'suspend_author' };
  const report = db
    .prepare(
      `SELECT r.*, m.user_id as author_id FROM reports r JOIN messages m ON m.id = r.message_id WHERE r.id = ?`
    )
    .get(reportId) as { id: string; message_id: string; author_id: string } | undefined;

  if (!report) {
    res.status(404).json({ error: 'Segnalazione non trovata' });
    return;
  }

  if (action === 'delete_message') {
    db.prepare(`UPDATE messages SET is_deleted = 1, content = '', attachment_url = NULL WHERE id = ?`).run(
      report.message_id
    );
    db.prepare("UPDATE reports SET status = 'resolved' WHERE id = ?").run(report.id);
  } else if (action === 'suspend_author') {
    db.prepare(`UPDATE messages SET is_deleted = 1, content = '', attachment_url = NULL WHERE id = ?`).run(
      report.message_id
    );
    db.prepare('UPDATE users SET is_suspended = 1 WHERE id = ?').run(report.author_id);
    db.prepare("UPDATE reports SET status = 'resolved' WHERE id = ?").run(report.id);
  } else {
    db.prepare("UPDATE reports SET status = 'dismissed' WHERE id = ?").run(report.id);
  }

  logAudit(req.user!.id, `admin:report_${action || 'dismiss'}`, 'report', report.id);
  res.json({ ok: true });
});

adminRouter.get('/banned-words', (_req, res) => {
  const words = db.prepare('SELECT * FROM banned_words ORDER BY created_at DESC').all();
  res.json({ words });
});

adminRouter.post('/banned-words', (req: AuthRequest, res) => {
  const { word, workspaceId } = req.body as { word?: string; workspaceId?: string | null };
  const clean = (word || '').trim().toLowerCase();
  if (!clean) {
    res.status(400).json({ error: 'Parola non valida' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO banned_words (id, workspace_id, word) VALUES (?, ?, ?)').run(
    id,
    workspaceId || null,
    clean
  );
  res.status(201).json({ id, word: clean });
});

adminRouter.delete('/banned-words/:id', (req, res) => {
  db.prepare('DELETE FROM banned_words WHERE id = ?').run(String(req.params.id));
  res.json({ ok: true });
});

adminRouter.get('/system', (_req, res) => {
  const dbSize = fs.existsSync(DB_PATH) ? fs.statSync(DB_PATH).size : 0;
  const uploadsSize = getDirSizeBytes(UPLOADS_DIR);
  const stats = {
    users: (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c,
    workspaces: (db.prepare('SELECT COUNT(*) as c FROM workspaces').get() as { c: number }).c,
    messages: (db.prepare('SELECT COUNT(*) as c FROM messages WHERE is_deleted = 0').get() as { c: number }).c,
    pendingReports: (db.prepare("SELECT COUNT(*) as c FROM reports WHERE status = 'pending'").get() as { c: number }).c,
    dbSizeBytes: dbSize,
    uploadsSizeBytes: uploadsSize,
  };
  const auditLogs = db
    .prepare(
      `SELECT l.*, u.username as actor_username
       FROM audit_logs l
       LEFT JOIN users u ON u.id = l.actor_id
       ORDER BY l.created_at DESC
       LIMIT 50`
    )
    .all();

  res.json({ stats, auditLogs });
});
