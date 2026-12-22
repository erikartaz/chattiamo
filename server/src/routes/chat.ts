import { Router } from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import { db, logAudit } from '../db.js';
import { AuthRequest, requireAuth } from '../auth.js';
import { config, UPLOADS_DIR } from '../config.js';
import { broadcastToChannelMembers, broadcastToWorkspace, getOnlineUserIds } from '../ws.js';

export const chatRouter = Router();
chatRouter.use(requireAuth);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase().replace(/[^a-z0-9.]/g, '');
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: config.maxUploadBytes },
});

function isWithinQuietHours(start: string, end: string): boolean {
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;

  if (startMin <= endMin) {
    return currentMinutes >= startMin && currentMinutes < endMin;
  }
  return currentMinutes >= startMin || currentMinutes < endMin;
}

function getWorkspaceIfMember(workspaceId: string, userId: string) {
  return db
    .prepare(
      `SELECT w.*, wm.role as member_role
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE w.id = ? AND wm.user_id = ?`
    )
    .get(workspaceId, userId) as
    | {
        id: string;
        name: string;
        slug: string;
        description: string;
        is_protected: number;
        allow_dm: number;
        allow_external_links: number;
        word_filter_enabled: number;
        quiet_hours_enabled: number;
        quiet_hours_start: string;
        quiet_hours_end: string;
        member_role: string;
      }
    | undefined;
}

function getChannelWithAccess(channelId: string, userId: string) {
  const channel = db
    .prepare('SELECT * FROM channels WHERE id = ?')
    .get(channelId) as
    | {
        id: string;
        workspace_id: string;
        name: string;
        description: string;
        type: 'public' | 'private' | 'dm';
        is_locked: number;
      }
    | undefined;

  if (!channel) return null;
  const workspace = getWorkspaceIfMember(channel.workspace_id, userId);
  if (!workspace) return null;

  if (channel.type !== 'public') {
    const isChanMember = db
      .prepare('SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?')
      .get(channelId, userId);
    if (!isChanMember) return null;
  }

  return { channel, workspace };
}

function hydrateMessages(channelId: string, limit = 60, before?: string) {
  const rows = before
    ? db
        .prepare(
          `SELECT m.*, u.username, u.display_name, u.avatar_color,
                  rm.content as reply_content, ru.display_name as reply_author
           FROM messages m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN messages rm ON rm.id = m.reply_to_id
           LEFT JOIN users ru ON ru.id = rm.user_id
           WHERE m.channel_id = ? AND m.created_at < ?
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(channelId, before, limit)
    : db
        .prepare(
          `SELECT m.*, u.username, u.display_name, u.avatar_color,
                  rm.content as reply_content, ru.display_name as reply_author
           FROM messages m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN messages rm ON rm.id = m.reply_to_id
           LEFT JOIN users ru ON ru.id = rm.user_id
           WHERE m.channel_id = ?
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(channelId, limit);

  const ordered = (rows as Array<Record<string, unknown>>).reverse();
  if (ordered.length === 0) return [];

  const msgIds = ordered.map((m) => m.id as string);
  const placeholders = msgIds.map(() => '?').join(',');
  const reactionRows = db
    .prepare(
      `SELECT message_id, emoji, user_id FROM message_reactions WHERE message_id IN (${placeholders})`
    )
    .all(...msgIds) as Array<{ message_id: string; emoji: string; user_id: string }>;

  const reactionsByMsg = new Map<string, Array<{ emoji: string; userIds: string[] }>>();
  for (const r of reactionRows) {
    let list = reactionsByMsg.get(r.message_id);
    if (!list) {
      list = [];
      reactionsByMsg.set(r.message_id, list);
    }
    let entry = list.find((e) => e.emoji === r.emoji);
    if (!entry) {
      entry = { emoji: r.emoji, userIds: [] };
      list.push(entry);
    }
    entry.userIds.push(r.user_id);
  }

  return ordered.map((m) => ({
    ...m,
    content: m.is_deleted ? 'Messaggio eliminato' : m.content,
    attachment_url: m.is_deleted ? null : m.attachment_url,
    reactions: reactionsByMsg.get(m.id as string) || [],
  }));
}

chatRouter.get('/workspaces', (req: AuthRequest, res) => {
  const rows = db
    .prepare(
      `SELECT w.*, wm.role as member_role
       FROM workspaces w
       JOIN workspace_members wm ON wm.workspace_id = w.id
       WHERE wm.user_id = ?
       ORDER BY w.created_at ASC`
    )
    .all(req.user!.id);

  res.json({ workspaces: rows });
});

chatRouter.get('/workspaces/:wsId/channels', (req: AuthRequest, res) => {
  const ws = getWorkspaceIfMember(String(req.params.wsId), req.user!.id);
  if (!ws) {
    res.status(403).json({ error: 'Non appartieni a questo workspace' });
    return;
  }

  const channels = db
    .prepare(
      `SELECT c.* FROM channels c
       WHERE c.workspace_id = ?
         AND (c.type = 'public' OR EXISTS (
           SELECT 1 FROM channel_members cm WHERE cm.channel_id = c.id AND cm.user_id = ?
         ))
       ORDER BY CASE c.type WHEN 'public' THEN 0 WHEN 'private' THEN 1 ELSE 2 END, c.created_at ASC`
    )
    .all(ws.id, req.user!.id) as Array<{
    id: string;
    workspace_id: string;
    name: string;
    description: string;
    type: 'public' | 'private' | 'dm';
  }>;

  // Enrich DM channels with partner info
  const enriched = channels.map((ch) => {
    if (ch.type !== 'dm') return ch;
    const partner = db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.avatar_color
         FROM channel_members cm
         JOIN users u ON u.id = cm.user_id
         WHERE cm.channel_id = ? AND cm.user_id != ?
         LIMIT 1`
      )
      .get(ch.id, req.user!.id) as
      | { id: string; username: string; display_name: string; avatar_color: string }
      | undefined;
    return {
      ...ch,
      dm_partner: partner || null,
    };
  });

  res.json({
    channels: enriched,
    quietHoursActive:
      ws.quiet_hours_enabled === 1 &&
      req.user!.role !== 'super_admin' &&
      isWithinQuietHours(ws.quiet_hours_start, ws.quiet_hours_end),
  });
});

chatRouter.post('/workspaces/:wsId/channels', (req: AuthRequest, res) => {
  const ws = getWorkspaceIfMember(String(req.params.wsId), req.user!.id);
  if (!ws) {
    res.status(403).json({ error: 'Non appartieni a questo workspace' });
    return;
  }

  const { name, description } = req.body as { name?: string; description?: string };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Nome canale obbligatorio' });
    return;
  }

  const cleanName = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-|-$/g, '');

  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Nome canale non valido (min 2 caratteri)' });
    return;
  }

  const existing = db
    .prepare("SELECT id FROM channels WHERE workspace_id = ? AND name = ? AND type != 'dm'")
    .get(ws.id, cleanName);
  if (existing) {
    res.status(409).json({ error: 'Esiste già un canale con questo nome' });
    return;
  }

  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, is_locked, created_by)
     VALUES (?, ?, ?, ?, 'public', 0, ?)`
  ).run(id, ws.id, cleanName, (description || '').trim(), req.user!.id);

  const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(id);
  logAudit(req.user!.id, 'channel:create', 'channel', id, `#${cleanName}`);
  broadcastToWorkspace(ws.id, 'channel:created', { workspaceId: ws.id, channel });
  res.status(201).json({ channel });
});

chatRouter.get('/workspaces/:wsId/members', (req: AuthRequest, res) => {
  const ws = getWorkspaceIfMember(String(req.params.wsId), req.user!.id);
  if (!ws) {
    res.status(403).json({ error: 'Non appartieni a questo workspace' });
    return;
  }

  const members = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.avatar_color, wm.role as workspace_role
       FROM workspace_members wm
       JOIN users u ON u.id = wm.user_id
       WHERE wm.workspace_id = ? AND u.is_suspended = 0
       ORDER BY u.display_name ASC`
    )
    .all(ws.id);

  res.json({
    members,
    onlineUserIds: getOnlineUserIds(ws.id),
  });
});

chatRouter.post('/workspaces/:wsId/dm', (req: AuthRequest, res) => {
  const ws = getWorkspaceIfMember(String(req.params.wsId), req.user!.id);
  if (!ws) {
    res.status(403).json({ error: 'Non appartieni a questo workspace' });
    return;
  }
  if (ws.allow_dm === 0 && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'I messaggi diretti sono disabilitati in questo spazio' });
    return;
  }

  const { targetUserId } = req.body as { targetUserId?: string };
  if (!targetUserId || targetUserId === req.user!.id) {
    res.status(400).json({ error: 'Utente destinatario non valido' });
    return;
  }

  // Strict workspace isolation: target MUST belong to the exact same workspace
  const targetMember = getWorkspaceIfMember(ws.id, targetUserId);
  if (!targetMember) {
    res.status(404).json({ error: 'Utente non trovato in questo workspace' });
    return;
  }

  // Check if DM channel already exists between these two users in this workspace
  const existing = db
    .prepare(
      `SELECT c.id FROM channels c
       JOIN channel_members cm1 ON cm1.channel_id = c.id AND cm1.user_id = ?
       JOIN channel_members cm2 ON cm2.channel_id = c.id AND cm2.user_id = ?
       WHERE c.workspace_id = ? AND c.type = 'dm'
       LIMIT 1`
    )
    .get(req.user!.id, targetUserId, ws.id) as { id: string } | undefined;

  if (existing) {
    res.json({ channelId: existing.id });
    return;
  }

  const channelId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO channels (id, workspace_id, name, description, type, created_by)
     VALUES (?, ?, ?, '', 'dm', ?)`
  ).run(channelId, ws.id, `dm-${req.user!.username}`, req.user!.id);

  db.prepare('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?)').run(
    channelId,
    req.user!.id
  );
  db.prepare('INSERT INTO channel_members (channel_id, user_id) VALUES (?, ?)').run(
    channelId,
    targetUserId
  );

  res.status(201).json({ channelId });
});

chatRouter.get('/channels/:channelId/messages', (req: AuthRequest, res) => {
  const access = getChannelWithAccess(String(req.params.channelId), req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato al canale' });
    return;
  }

  const before = typeof req.query.before === 'string' ? req.query.before : undefined;
  const messages = hydrateMessages(access.channel.id, 60, before);
  res.json({ messages });
});

chatRouter.post('/channels/:channelId/messages', (req: AuthRequest, res) => {
  const access = getChannelWithAccess(String(req.params.channelId), req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato al canale' });
    return;
  }

  const { channel, workspace } = access;

  if (channel.is_locked === 1 && req.user!.role !== 'super_admin') {
    res.status(403).json({
      error: 'Questo canale è stato bloccato dall’amministratore (sola lettura).',
    });
    return;
  }

  if (
    workspace.quiet_hours_enabled === 1 &&
    req.user!.role !== 'super_admin' &&
    isWithinQuietHours(workspace.quiet_hours_start, workspace.quiet_hours_end)
  ) {
    res.status(403).json({
      error: `Modalità Riposo attiva (${workspace.quiet_hours_start} - ${workspace.quiet_hours_end}). Potrai scrivere di nuovo più tardi.`,
    });
    return;
  }

  const { content, replyToId, attachmentUrl, attachmentType, attachmentName } = req.body as {
    content?: string;
    replyToId?: string;
    attachmentUrl?: string;
    attachmentType?: 'image' | 'audio' | 'file';
    attachmentName?: string;
  };

  const text = (content || '').trim();
  if (!text && !attachmentUrl) {
    res.status(400).json({ error: 'Il messaggio non può essere vuoto' });
    return;
  }

  // External links policy
  if (workspace.allow_external_links === 0 && req.user!.role !== 'super_admin') {
    if (/https?:\/\/|www\./i.test(text)) {
      res.status(400).json({
        error: 'I link esterni non sono consentiti in questo spazio protetto.',
      });
      return;
    }
  }

  // Word filter policy
  if (workspace.word_filter_enabled === 1 && text) {
    const words = db
      .prepare(
        'SELECT word FROM banned_words WHERE workspace_id IS NULL OR workspace_id = ?'
      )
      .all(workspace.id) as Array<{ word: string }>;

    const lower = text.toLowerCase();
    const matched = words.find((w) => {
      const escaped = w.word.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
    });
    if (matched) {
      res.status(400).json({
        error: 'Il messaggio contiene parole non consentite in questo spazio.',
      });
      return;
    }
  }

  const msgId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO messages (id, channel_id, user_id, content, reply_to_id, attachment_url, attachment_type, attachment_name)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msgId,
    channel.id,
    req.user!.id,
    text,
    replyToId || null,
    attachmentUrl || null,
    attachmentType || null,
    attachmentName || null
  );

  const hydrated = hydrateMessages(channel.id, 1)[0];
  broadcastToChannelMembers(workspace.id, channel.id, channel.type, 'message:new', {
    channelId: channel.id,
    message: hydrated,
  });

  res.status(201).json({ message: hydrated });
});

chatRouter.patch('/messages/:messageId', (req: AuthRequest, res) => {
  const msg = db
    .prepare('SELECT * FROM messages WHERE id = ?')
    .get(String(req.params.messageId)) as
    | { id: string; channel_id: string; user_id: string; is_deleted: number }
    | undefined;

  if (!msg || msg.is_deleted) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const access = getChannelWithAccess(msg.channel_id, req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato' });
    return;
  }

  if (msg.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Puoi modificare solo i tuoi messaggi' });
    return;
  }

  const { content } = req.body as { content?: string };
  const text = (content || '').trim();
  if (!text) {
    res.status(400).json({ error: 'Il messaggio non può essere vuoto' });
    return;
  }

  db.prepare(
    `UPDATE messages SET content = ?, is_edited = 1, updated_at = datetime('now') WHERE id = ?`
  ).run(text, msg.id);

  broadcastToChannelMembers(
    access.workspace.id,
    access.channel.id,
    access.channel.type,
    'message:updated',
    { channelId: access.channel.id, messageId: msg.id, content: text, is_edited: 1 }
  );

  res.json({ ok: true });
});

chatRouter.delete('/messages/:messageId', (req: AuthRequest, res) => {
  const msg = db
    .prepare('SELECT * FROM messages WHERE id = ?')
    .get(String(req.params.messageId)) as
    | { id: string; channel_id: string; user_id: string }
    | undefined;

  if (!msg) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const access = getChannelWithAccess(msg.channel_id, req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato' });
    return;
  }

  if (msg.user_id !== req.user!.id && req.user!.role !== 'super_admin') {
    res.status(403).json({ error: 'Non puoi eliminare questo messaggio' });
    return;
  }

  db.prepare(
    `UPDATE messages SET is_deleted = 1, content = '', attachment_url = NULL, updated_at = datetime('now') WHERE id = ?`
  ).run(msg.id);

  broadcastToChannelMembers(
    access.workspace.id,
    access.channel.id,
    access.channel.type,
    'message:deleted',
    { channelId: access.channel.id, messageId: msg.id }
  );

  res.json({ ok: true });
});

chatRouter.post('/messages/:messageId/reactions', (req: AuthRequest, res) => {
  const { emoji } = req.body as { emoji?: string };
  if (!emoji || emoji.length > 16) {
    res.status(400).json({ error: 'Emoji non valida' });
    return;
  }

  const msg = db
    .prepare('SELECT id, channel_id FROM messages WHERE id = ? AND is_deleted = 0')
    .get(String(req.params.messageId)) as { id: string; channel_id: string } | undefined;
  if (!msg) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const access = getChannelWithAccess(msg.channel_id, req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato' });
    return;
  }

  const existing = db
    .prepare(
      'SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'
    )
    .get(msg.id, req.user!.id, emoji);

  if (existing) {
    db.prepare(
      'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?'
    ).run(msg.id, req.user!.id, emoji);
  } else {
    db.prepare(
      'INSERT INTO message_reactions (message_id, user_id, emoji) VALUES (?, ?, ?)'
    ).run(msg.id, req.user!.id, emoji);
  }

  const reactionRows = db
    .prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id = ?')
    .all(msg.id) as Array<{ emoji: string; user_id: string }>;

  const grouped: Array<{ emoji: string; userIds: string[] }> = [];
  for (const r of reactionRows) {
    let entry = grouped.find((g) => g.emoji === r.emoji);
    if (!entry) {
      entry = { emoji: r.emoji, userIds: [] };
      grouped.push(entry);
    }
    entry.userIds.push(r.user_id);
  }

  broadcastToChannelMembers(
    access.workspace.id,
    access.channel.id,
    access.channel.type,
    'reaction:updated',
    { channelId: access.channel.id, messageId: msg.id, reactions: grouped }
  );

  res.json({ reactions: grouped });
});

chatRouter.post('/messages/:messageId/report', (req: AuthRequest, res) => {
  const { reason } = req.body as { reason?: string };
  const msg = db
    .prepare('SELECT id, channel_id FROM messages WHERE id = ?')
    .get(String(req.params.messageId)) as { id: string; channel_id: string } | undefined;

  if (!msg) {
    res.status(404).json({ error: 'Messaggio non trovato' });
    return;
  }

  const access = getChannelWithAccess(msg.channel_id, req.user!.id);
  if (!access) {
    res.status(403).json({ error: 'Accesso negato' });
    return;
  }

  db.prepare(
    `INSERT INTO reports (id, message_id, workspace_id, reported_by, reason)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    msg.id,
    access.workspace.id,
    req.user!.id,
    (reason || 'Contenuto inappropriato').slice(0, 300)
  );

  logAudit(req.user!.id, 'message:report', 'message', msg.id, reason || 'Segnalazione utente');
  res.status(201).json({ ok: true });
});

chatRouter.post('/upload', upload.single('file'), (req: AuthRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Nessun file ricevuto' });
    return;
  }

  const workspaceId = req.body?.workspaceId as string | undefined;
  const ws = workspaceId ? getWorkspaceIfMember(workspaceId, req.user!.id) : undefined;
  const mime = req.file.mimetype.toLowerCase();

  let attachmentType: 'image' | 'audio' | 'file' = 'file';
  if (mime.startsWith('image/')) {
    attachmentType = 'image';
  } else if (mime.startsWith('audio/')) {
    attachmentType = 'audio';
  }

  // Protected workspaces only allow images and voice audio (no arbitrary executables/files)
  if (ws?.is_protected === 1 && attachmentType === 'file' && req.user!.role !== 'super_admin') {
    res.status(403).json({
      error: 'In questo spazio protetto sono consentiti solo immagini e messaggi vocali.',
    });
    return;
  }

  res.status(201).json({
    url: `/uploads/${req.file.filename}`,
    type: attachmentType,
    name: req.file.originalname,
  });
});
