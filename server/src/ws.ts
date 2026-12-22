import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { SESSION_COOKIE_NAME, verifySessionToken, getUserById, isUserSuspended } from './auth.js';
import { db } from './db.js';

interface ClientMeta {
  ws: WebSocket;
  userId: string;
  username: string;
  displayName: string;
  workspaceIds: Set<string>;
}

const clients = new Set<ClientMeta>();

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

export function getUserWorkspaceIds(userId: string): Set<string> {
  const rows = db
    .prepare('SELECT workspace_id FROM workspace_members WHERE user_id = ?')
    .all(userId) as Array<{ workspace_id: string }>;
  return new Set(rows.map((r) => r.workspace_id));
}

export function refreshUserWorkspaces(userId: string) {
  const nextSet = getUserWorkspaceIds(userId);
  for (const client of clients) {
    if (client.userId === userId) {
      client.workspaceIds = nextSet;
    }
  }
}

export function getOnlineUserIds(workspaceId: string): string[] {
  const ids = new Set<string>();
  for (const c of clients) {
    if (c.workspaceIds.has(workspaceId) && c.ws.readyState === WebSocket.OPEN) {
      ids.add(c.userId);
    }
  }
  return Array.from(ids);
}

export function broadcastToWorkspace(workspaceId: string, event: string, payload: unknown) {
  const data = JSON.stringify({ event, payload });
  for (const c of clients) {
    if (c.workspaceIds.has(workspaceId) && c.ws.readyState === WebSocket.OPEN) {
      c.ws.send(data);
    }
  }
}

export function broadcastToChannelMembers(
  workspaceId: string,
  channelId: string,
  channelType: string,
  event: string,
  payload: unknown
) {
  if (channelType === 'public') {
    broadcastToWorkspace(workspaceId, event, payload);
    return;
  }

  const memberRows = db
    .prepare('SELECT user_id FROM channel_members WHERE channel_id = ?')
    .all(channelId) as Array<{ user_id: string }>;
  const allowedUsers = new Set(memberRows.map((m) => m.user_id));

  const data = JSON.stringify({ event, payload });
  for (const c of clients) {
    if (
      c.workspaceIds.has(workspaceId) &&
      allowedUsers.has(c.userId) &&
      c.ws.readyState === WebSocket.OPEN
    ) {
      c.ws.send(data);
    }
  }
}

export function setupWebSocket(server: HttpServer) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const verified = verifySessionToken(token);
    if (!verified) {
      ws.close(4001, 'Invalid session');
      return;
    }

    const user = getUserById(verified.sub);
    if (!user || isUserSuspended(user)) {
      ws.close(4003, 'Forbidden');
      return;
    }

    const meta: ClientMeta = {
      ws,
      userId: user.id,
      username: user.username,
      displayName: user.display_name,
      workspaceIds: getUserWorkspaceIds(user.id),
    };
    clients.add(meta);

    // Notify workspaces of online presence
    for (const wsId of meta.workspaceIds) {
      broadcastToWorkspace(wsId, 'presence:update', {
        workspaceId: wsId,
        onlineUserIds: getOnlineUserIds(wsId),
      });
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          event?: string;
          payload?: { workspaceId?: string; channelId?: string };
        };
        if (
          (msg.event === 'typing:start' || msg.event === 'typing:stop') &&
          msg.payload?.workspaceId &&
          msg.payload?.channelId &&
          meta.workspaceIds.has(msg.payload.workspaceId)
        ) {
          const channel = db
            .prepare('SELECT type FROM channels WHERE id = ? AND workspace_id = ?')
            .get(msg.payload.channelId, msg.payload.workspaceId) as { type: string } | undefined;

          if (channel) {
            broadcastToChannelMembers(
              msg.payload.workspaceId,
              msg.payload.channelId,
              channel.type,
              msg.event,
              {
                channelId: msg.payload.channelId,
                userId: meta.userId,
                displayName: meta.displayName,
              }
            );
          }
        }
      } catch {
        // Ignore malformed ws messages
      }
    });

    ws.on('close', () => {
      clients.delete(meta);
      for (const wsId of meta.workspaceIds) {
        broadcastToWorkspace(wsId, 'presence:update', {
          workspaceId: wsId,
          onlineUserIds: getOnlineUserIds(wsId),
        });
      }
    });
  });
}
