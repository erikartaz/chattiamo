import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { db, logAudit } from '../db.js';
import {
  AuthRequest,
  clearSessionCookie,
  isUserSuspended,
  requireAuth,
  setSessionCookie,
  signSessionToken,
} from '../auth.js';

export const authRouter = Router();

authRouter.post('/login', (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Inserisci username e password' });
    return;
  }

  const normalized = username.toLowerCase().trim();
  const row = db
    .prepare(
      `SELECT id, username, display_name, password_hash, role, avatar_color,
              must_change_password, is_suspended, suspended_until
       FROM users WHERE username = ?`
    )
    .get(normalized) as
    | {
        id: string;
        username: string;
        display_name: string;
        password_hash: string;
        role: 'super_admin' | 'member';
        avatar_color: string;
        must_change_password: number;
        is_suspended: number;
        suspended_until: string | null;
      }
    | undefined;

  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    res.status(401).json({ error: 'Username o password non validi' });
    return;
  }

  if (isUserSuspended(row)) {
    res.status(403).json({ error: 'Account temporaneamente sospeso dall’amministratore' });
    return;
  }

  const token = signSessionToken(row.id);
  setSessionCookie(req, res, token);
  logAudit(row.id, 'auth:login', 'user', row.id, `Login effettuato da ${row.username}`);

  res.json({
    user: {
      id: row.id,
      username: row.username,
      display_name: row.display_name,
      role: row.role,
      avatar_color: row.avatar_color,
      must_change_password: row.must_change_password,
    },
  });
});

authRouter.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

authRouter.post('/change-password', requireAuth, (req: AuthRequest, res) => {
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };

  if (!newPassword || newPassword.length < 6) {
    res.status(400).json({ error: 'La nuova password deve avere almeno 6 caratteri' });
    return;
  }

  const userRow = db
    .prepare('SELECT password_hash, must_change_password FROM users WHERE id = ?')
    .get(req.user!.id) as { password_hash: string; must_change_password: number } | undefined;

  if (!userRow) {
    res.status(404).json({ error: 'Utente non trovato' });
    return;
  }

  if (userRow.must_change_password === 0) {
    if (!currentPassword || !bcrypt.compareSync(currentPassword, userRow.password_hash)) {
      res.status(400).json({ error: 'Password attuale non corretta' });
      return;
    }
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
    newHash,
    req.user!.id
  );
  logAudit(req.user!.id, 'auth:change_password', 'user', req.user!.id, 'Password aggiornata');

  res.json({ ok: true });
});
