import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { db } from './db.js';

export const SESSION_COOKIE_NAME = 'chattiamo_session';

export interface AuthUser {
  id: string;
  username: string;
  display_name: string;
  role: 'super_admin' | 'member';
  avatar_color: string;
  must_change_password: number;
  is_suspended: number;
  suspended_until: string | null;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export function signSessionToken(userId: string): string {
  return jwt.sign({ sub: userId }, config.sessionSecret, { expiresIn: '7d' });
}

export function verifySessionToken(token: string): { sub: string } | null {
  try {
    const payload = jwt.verify(token, config.sessionSecret);
    if (typeof payload === 'object' && payload !== null && typeof payload.sub === 'string') {
      return { sub: payload.sub };
    }
    return null;
  } catch {
    return null;
  }
}

export function setSessionCookie(req: Request, res: Response, token: string) {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production' && isHttps,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

export function clearSessionCookie(res: Response) {
  res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
}

export function getUserById(userId: string): AuthUser | undefined {
  const row = db
    .prepare(
      `SELECT id, username, display_name, role, avatar_color, must_change_password, is_suspended, suspended_until
       FROM users WHERE id = ?`
    )
    .get(userId) as AuthUser | undefined;
  return row;
}

export function isUserSuspended(user: AuthUser): boolean {
  if (user.is_suspended === 1) return true;
  if (user.suspended_until) {
    return new Date(user.suspended_until).getTime() > Date.now();
  }
  return false;
}

export function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'Autenticazione richiesta' });
    return;
  }

  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Sessione non valida o scaduta' });
    return;
  }

  const user = getUserById(verified.sub);
  if (!user) {
    res.status(401).json({ error: 'Utente non trovato' });
    return;
  }

  if (isUserSuspended(user)) {
    res.status(403).json({ error: 'Account temporaneamente sospeso dall’amministratore' });
    return;
  }

  req.user = user;
  next();
}

export function requireSuperAdmin(req: AuthRequest, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'super_admin') {
    res.status(403).json({ error: 'Accesso riservato all’amministratore' });
    return;
  }
  next();
}
