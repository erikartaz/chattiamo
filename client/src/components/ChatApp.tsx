import { useEffect, useRef, useState } from 'react';
import {
  Flag,
  Hash,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Paperclip,
  Pencil,
  Plus,
  Reply,
  Send,
  Shield,
  ShieldAlert,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { Channel, Message, User, Workspace, WorkspaceMember } from '../types';
import { ThemeToggle } from './ThemeToggle';
import { VoiceRecorder } from './VoiceRecorder';
import { VoicePlayer } from './VoicePlayer';

const QUICK_EMOJIS = ['👍', '❤️', '😂', '🎉', '😮', '👏', '🙌', '🔥'];

export function ChatApp({
  user,
  dark,
  onToggleTheme,
  onOpenAdmin,
  onOpenPasswordModal,
  onLogout,
}: {
  user: User;
  dark: boolean;
  onToggleTheme: () => void;
  onOpenAdmin: () => void;
  onOpenPasswordModal: () => void;
  onLogout: () => void;
}) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [quietHoursActive, setQuietHoursActive] = useState(false);

  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showDmModal, setShowDmModal] = useState(false);
  const [showCreateChannelModal, setShowCreateChannelModal] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelDesc, setNewChannelDesc] = useState('');
  const [channelError, setChannelError] = useState('');
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [sendError, setSendError] = useState('');

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const activeChannelRef = useRef(activeChannelId);
  const activeWsRef = useRef(activeWsId);

  activeChannelRef.current = activeChannelId;
  activeWsRef.current = activeWsId;

  const activeWorkspace = workspaces.find((w) => w.id === activeWsId);
  const activeChannel = channels.find((c) => c.id === activeChannelId);

  useEffect(() => {
    api<{ workspaces: Workspace[] }>('/api/workspaces').then((res) => {
      setWorkspaces(res.workspaces);
      if (res.workspaces.length > 0) {
        setActiveWsId(res.workspaces[0].id);
      }
    });
  }, []);

  useEffect(() => {
    if (!activeWsId) return;
    Promise.all([
      api<{ channels: Channel[]; quietHoursActive: boolean }>(
        `/api/workspaces/${activeWsId}/channels`
      ),
      api<{ members: WorkspaceMember[]; onlineUserIds: string[] }>(
        `/api/workspaces/${activeWsId}/members`
      ),
    ]).then(([chRes, memRes]) => {
      setChannels(chRes.channels);
      setQuietHoursActive(chRes.quietHoursActive);
      setMembers(memRes.members);
      setOnlineUserIds(memRes.onlineUserIds);
      if (chRes.channels.length > 0) {
        setActiveChannelId(chRes.channels[0].id);
      } else {
        setActiveChannelId('');
        setMessages([]);
      }
    });
  }, [activeWsId]);

  useEffect(() => {
    if (!activeChannelId) return;
    api<{ messages: Message[] }>(`/api/channels/${activeChannelId}/messages`).then((res) => {
      setMessages(res.messages);
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'auto' }), 40);
    });
  }, [activeChannelId]);

  // WebSocket connection
  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data) as { event: string; payload: Record<string, unknown> };
        if (data.event === 'message:new') {
          const { channelId, message } = data.payload as { channelId: string; message: Message };
          if (channelId === activeChannelRef.current) {
            setMessages((prev) =>
              prev.some((m) => m.id === message.id) ? prev : [...prev, message]
            );
            setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
          }
        } else if (data.event === 'message:updated') {
          const { channelId, messageId, content, is_edited } = data.payload as {
            channelId: string;
            messageId: string;
            content: string;
            is_edited: number;
          };
          if (channelId === activeChannelRef.current) {
            setMessages((prev) =>
              prev.map((m) => (m.id === messageId ? { ...m, content, is_edited } : m))
            );
          }
        } else if (data.event === 'message:deleted') {
          const { channelId, messageId } = data.payload as {
            channelId: string;
            messageId: string;
          };
          if (channelId === activeChannelRef.current) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? { ...m, is_deleted: 1, content: 'Messaggio eliminato', attachment_url: null }
                  : m
              )
            );
          }
        } else if (data.event === 'reaction:updated') {
          const { channelId, messageId, reactions } = data.payload as {
            channelId: string;
            messageId: string;
            reactions: Message['reactions'];
          };
          if (channelId === activeChannelRef.current) {
            setMessages((prev) =>
              prev.map((m) => (m.id === messageId ? { ...m, reactions } : m))
            );
          }
        } else if (data.event === 'presence:update') {
          const { workspaceId, onlineUserIds: ids } = data.payload as {
            workspaceId: string;
            onlineUserIds: string[];
          };
          if (workspaceId === activeWsRef.current) {
            setOnlineUserIds(ids);
          }
        } else if (data.event === 'typing:start') {
          const { channelId, userId, displayName } = data.payload as {
            channelId: string;
            userId: string;
            displayName: string;
          };
          if (channelId === activeChannelRef.current && userId !== user.id) {
            setTypingUsers((prev) => ({ ...prev, [userId]: displayName }));
          }
        } else if (data.event === 'typing:stop') {
          const { userId } = data.payload as { userId: string };
          setTypingUsers((prev) => {
            const copy = { ...prev };
            delete copy[userId];
            return copy;
          });
        } else if (data.event === 'channel:created') {
          const { workspaceId, channel } = data.payload as {
            workspaceId: string;
            channel: Channel;
          };
          if (workspaceId === activeWsRef.current) {
            setChannels((prev) =>
              prev.some((c) => c.id === channel.id) ? prev : [...prev, channel]
            );
          }
        } else if (data.event === 'channel:updated') {
          const { workspaceId, channel } = data.payload as {
            workspaceId: string;
            channel: Channel;
          };
          if (workspaceId === activeWsRef.current) {
            setChannels((prev) =>
              prev.map((c) => (c.id === channel.id ? { ...c, ...channel } : c))
            );
          }
        } else if (data.event === 'channel:deleted') {
          const { workspaceId, channelId } = data.payload as {
            workspaceId: string;
            channelId: string;
          };
          if (workspaceId === activeWsRef.current) {
            setChannels((prev) => prev.filter((c) => c.id !== channelId));
            if (activeChannelRef.current === channelId) {
              setActiveChannelId('');
              setMessages([]);
            }
          }
        }
      } catch {
        // Ignore
      }
    };

    return () => {
      ws.close();
    };
  }, [user.id]);

  function emitTyping(isTyping: boolean) {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (!activeWsId || !activeChannelId) return;
    wsRef.current.send(
      JSON.stringify({
        event: isTyping ? 'typing:start' : 'typing:stop',
        payload: { workspaceId: activeWsId, channelId: activeChannelId },
      })
    );
  }

  async function sendMessage(payload: {
    content?: string;
    attachmentUrl?: string;
    attachmentType?: 'image' | 'audio' | 'file';
    attachmentName?: string;
  }) {
    if (!activeChannelId) return;
    setSendError('');
    try {
      await api(`/api/channels/${activeChannelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          replyToId: replyTo?.id,
        }),
      });
      setDraft('');
      setReplyTo(null);
      emitTyping(false);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Errore invio messaggio');
    }
  }

  async function handleFileUpload(file: File, forceAudio = false) {
    if (!activeWsId) return;
    const form = new FormData();
    form.append('file', file);
    form.append('workspaceId', activeWsId);
    try {
      const uploaded = await api<{
        url: string;
        type: 'image' | 'audio' | 'file';
        name: string;
      }>('/api/upload', {
        method: 'POST',
        body: form,
      });
      await sendMessage({
        attachmentUrl: uploaded.url,
        attachmentType: forceAudio ? 'audio' : uploaded.type,
        attachmentName: uploaded.name,
      });
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Errore caricamento file');
    }
  }

  async function startDm(targetUserId: string) {
    if (!activeWsId) return;
    const res = await api<{ channelId: string }>(`/api/workspaces/${activeWsId}/dm`, {
      method: 'POST',
      body: JSON.stringify({ targetUserId }),
    });
    const chRes = await api<{ channels: Channel[]; quietHoursActive: boolean }>(
      `/api/workspaces/${activeWsId}/channels`
    );
    setChannels(chRes.channels);
    setActiveChannelId(res.channelId);
    setShowDmModal(false);
    setMobileMenuOpen(false);
  }

  async function toggleReaction(messageId: string, emoji: string) {
    await api(`/api/messages/${messageId}/reactions`, {
      method: 'POST',
      body: JSON.stringify({ emoji }),
    });
  }

  async function handleDeleteMessage(messageId: string) {
    await api(`/api/messages/${messageId}`, { method: 'DELETE' });
  }

  async function handleSaveEdit(messageId: string) {
    const trimmed = editingContent.trim();
    if (!trimmed) return;
    try {
      await api(`/api/messages/${messageId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: trimmed }),
      });
      setEditingMessageId(null);
      setEditingContent('');
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Errore modifica messaggio');
    }
  }

  async function handleReportMessage(messageId: string) {
    const reason = window.prompt('Perché vuoi segnalare questo messaggio all’amministratore?');
    if (reason === null) return;
    await api(`/api/messages/${messageId}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    alert('Segnalazione inviata all’amministratore.');
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!activeWsId || !newChannelName.trim()) return;
    setChannelError('');
    try {
      const res = await api<{ channel: Channel }>(`/api/workspaces/${activeWsId}/channels`, {
        method: 'POST',
        body: JSON.stringify({ name: newChannelName, description: newChannelDesc }),
      });
      setChannels((prev) =>
        prev.some((c) => c.id === res.channel.id) ? prev : [...prev, res.channel]
      );
      setActiveChannelId(res.channel.id);
      setNewChannelName('');
      setNewChannelDesc('');
      setShowCreateChannelModal(false);
      setMobileMenuOpen(false);
    } catch (err) {
      setChannelError(err instanceof Error ? err.message : 'Errore creazione canale');
    }
  }

  const publicChannels = channels.filter((c) => c.type !== 'dm');
  const dmChannels = channels.filter((c) => c.type === 'dm');
  const typingList = Object.values(typingUsers);
  const isChannelLocked = activeChannel?.is_locked === 1 && user.role !== 'super_admin';
  const composerDisabled = !activeChannelId || quietHoursActive || isChannelLocked;

  return (
    <div className="h-screen flex bg-slate-50 dark:bg-zinc-950 text-slate-900 dark:text-zinc-100 overflow-hidden">
      {/* Mobile backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 md:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Workspace Rail + Channel Sidebar */}
      <aside
        className={`fixed md:static inset-y-0 left-0 z-40 flex h-full transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Leftmost Workspace Rail */}
        <div className="w-16 bg-slate-900 dark:bg-zinc-950 border-r border-slate-800 shadow-xl shadow-black/20 flex flex-col items-center py-3 gap-3 shrink-0 z-10">
          {workspaces.map((ws) => {
            const active = ws.id === activeWsId;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => setActiveWsId(ws.id)}
                title={ws.name}
                className={`h-11 w-11 rounded-2xl font-semibold text-sm flex items-center justify-center transition cursor-pointer ${
                  active
                    ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 rounded-xl'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700 hover:text-white'
                }`}
              >
                {ws.name.slice(0, 2).toUpperCase()}
              </button>
            );
          })}

          <div className="mt-auto flex flex-col items-center gap-2.5">
            {user.role === 'super_admin' && (
              <button
                type="button"
                onClick={onOpenAdmin}
                title="Consolle di Amministrazione"
                className="h-10 w-10 rounded-xl bg-slate-800 hover:bg-indigo-600 text-slate-300 hover:text-white flex items-center justify-center transition cursor-pointer"
              >
                <Shield className="w-5 h-5" />
              </button>
            )}
            <ThemeToggle dark={dark} onToggle={onToggleTheme} compact />
          </div>
        </div>

        {/* Channel & DM Sidebar */}
        <div className="w-64 bg-white dark:bg-zinc-900 border-r border-slate-200 dark:border-zinc-800 shadow-xl shadow-slate-300/50 dark:shadow-black/50 flex flex-col shrink-0 z-10">
          <div className="h-14 px-4 border-b border-slate-200 dark:border-zinc-800 flex items-center justify-between">
            <div className="min-w-0">
              <h2 className="font-semibold text-sm truncate">
                {activeWorkspace?.name || 'Chattiamo'}
              </h2>
              {activeWorkspace?.is_protected === 1 && (
                <span className="text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                  Spazio Protetto
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="md:hidden p-1 text-slate-400"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-5">
            <div>
              <div className="px-2 mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Canali
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setChannelError('');
                    setShowCreateChannelModal(true);
                  }}
                  title="Crea nuovo canale"
                  className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-indigo-600 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-0.5">
                {publicChannels.map((ch) => {
                  const active = ch.id === activeChannelId;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => {
                        setActiveChannelId(ch.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                        active
                          ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                          : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70'
                      }`}
                    >
                      <Hash className="w-4 h-4 shrink-0 opacity-70" />
                      <span className="truncate flex-1 text-left">{ch.name}</span>
                      {ch.is_locked === 1 && (
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeWorkspace?.allow_dm === 1 && (
              <div>
                <div className="px-2 mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    Messaggi Diretti
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowDmModal(true)}
                    title="Nuovo messaggio diretto"
                    className="p-0.5 rounded hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-400 hover:text-indigo-600 cursor-pointer"
                  >
                    <MessageSquarePlus className="w-4 h-4" />
                  </button>
                </div>
                <div className="space-y-0.5">
                  {dmChannels.map((ch) => {
                    const active = ch.id === activeChannelId;
                    const partner = ch.dm_partner;
                    const isOnline = partner ? onlineUserIds.includes(partner.id) : false;
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          setActiveChannelId(ch.id);
                          setMobileMenuOpen(false);
                        }}
                        className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm font-medium transition cursor-pointer ${
                          active
                            ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                            : 'text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800/70'
                        }`}
                      >
                        <div className="relative shrink-0">
                          <div
                            className="h-6 w-6 rounded-full text-[10px] font-bold text-white flex items-center justify-center"
                            style={{ backgroundColor: partner?.avatar_color || '#6366f1' }}
                          >
                            {(partner?.display_name || '?').slice(0, 2).toUpperCase()}
                          </div>
                          <span
                            className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-zinc-900 ${
                              isOnline ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-zinc-600'
                            }`}
                          />
                        </div>
                        <span className="truncate">{partner?.display_name || 'Chat privata'}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Current User Footer */}
          <div className="relative p-3 border-t border-slate-200 dark:border-zinc-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-zinc-950/40">
            {showUserMenu && (
              <div className="absolute bottom-16 left-3 right-3 z-30 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl shadow-slate-400/40 dark:shadow-black/70 p-1.5 space-y-1">
                <div className="px-2.5 py-1.5 border-b border-slate-100 dark:border-zinc-800">
                  <div className="text-xs font-semibold truncate">{user.display_name}</div>
                  <div className="text-[11px] text-slate-400 truncate">@{user.username}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowUserMenu(false);
                    onOpenPasswordModal();
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-xl text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer transition"
                >
                  <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                  Cambia password
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowUserMenu((s) => !s)}
              title="Opzioni account"
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left rounded-xl p-1 -m-1 hover:bg-slate-200/60 dark:hover:bg-zinc-800/70 transition cursor-pointer"
            >
              <div
                className="h-8 w-8 rounded-full text-white text-xs font-semibold flex items-center justify-center shrink-0 shadow-md"
                style={{ backgroundColor: user.avatar_color }}
              >
                {user.display_name.slice(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{user.display_name}</div>
                <div className="text-[11px] text-slate-400 truncate">@{user.username}</div>
              </div>
            </button>
            <button
              type="button"
              onClick={onLogout}
              title="Esci"
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Chat Area */}
      <main className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Header */}
        <header className="h-14 border-b border-slate-200 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur-md shadow-md shadow-slate-200/60 dark:shadow-black/40 px-4 flex items-center justify-between shrink-0 z-10">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800"
            >
              <Menu className="w-5 h-5" />
            </button>
            {activeChannel ? (
              <div className="flex items-center gap-2 min-w-0">
                {activeChannel.type === 'dm' ? (
                  <span className="font-semibold text-sm sm:text-base truncate">
                    {activeChannel.dm_partner?.display_name || 'Chat privata'}
                  </span>
                ) : (
                  <>
                    <Hash className="w-5 h-5 text-slate-400 shrink-0" />
                    <span className="font-semibold text-sm sm:text-base truncate">
                      {activeChannel.name}
                    </span>
                    {activeChannel.description && (
                      <span className="hidden sm:inline text-xs text-slate-400 truncate">
                        — {activeChannel.description}
                      </span>
                    )}
                  </>
                )}
              </div>
            ) : (
              <span className="text-sm text-slate-400">Seleziona un canale</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {activeChannel?.is_locked === 1 && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300">
                <Lock className="w-3.5 h-3.5" />
                Canale bloccato
              </span>
            )}
            {quietHoursActive && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300">
                <Moon className="w-3.5 h-3.5" />
                Modalità Riposo
              </span>
            )}
          </div>
        </header>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 dark:text-zinc-500">
              <p className="text-sm font-medium">Nessun messaggio ancora qui.</p>
              <p className="text-xs mt-1">Inizia la conversazione scrivendo qui sotto!</p>
            </div>
          ) : (
            messages.map((m) => {
              const isOwn = m.user_id === user.id;
              return (
                <div
                  key={m.id}
                  className="group flex items-start gap-3 rounded-2xl px-2.5 py-1.5 -mx-2.5 hover:bg-slate-100/70 dark:hover:bg-zinc-900/70 transition"
                >
                  <div
                    className="h-9 w-9 rounded-full text-white text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5"
                    style={{ backgroundColor: m.avatar_color }}
                  >
                    {m.display_name.slice(0, 2).toUpperCase()}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-baseline gap-2">
                      <span className="font-semibold text-sm">{m.display_name}</span>
                      <span className="text-[11px] text-slate-400">
                        {new Date(m.created_at + 'Z').toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {m.is_edited === 1 && !m.is_deleted && (
                        <span className="text-[10px] text-slate-400 italic">(modificato)</span>
                      )}
                    </div>

                    {m.reply_to_id && m.reply_content && (
                      <div className="mt-1 mb-1 pl-2.5 border-l-2 border-indigo-400 text-xs text-slate-500 dark:text-zinc-400 truncate">
                        <span className="font-medium">{m.reply_author}: </span>
                        {m.reply_content}
                      </div>
                    )}

                    {editingMessageId === m.id ? (
                      <div className="mt-1.5 flex flex-col gap-1.5 max-w-xl">
                        <input
                          type="text"
                          autoFocus
                          value={editingContent}
                          onChange={(e) => setEditingContent(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleSaveEdit(m.id);
                            } else if (e.key === 'Escape') {
                              setEditingMessageId(null);
                            }
                          }}
                          className="w-full rounded-xl border border-indigo-400 bg-white dark:bg-zinc-950 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
                        />
                        <div className="flex items-center gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => handleSaveEdit(m.id)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-medium cursor-pointer"
                          >
                            Salva
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingMessageId(null)}
                            className="px-2.5 py-1 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            Annulla
                          </button>
                          <span className="text-[11px] text-slate-400">
                            Invio per salvare · Esc per annullare
                          </span>
                        </div>
                      </div>
                    ) : (
                      m.content && (
                        <p
                          className={`text-sm leading-relaxed break-words whitespace-pre-wrap ${
                            m.is_deleted ? 'italic text-slate-400' : ''
                          }`}
                        >
                          {m.content}
                        </p>
                      )
                    )}

                    {!m.is_deleted && m.attachment_url && m.attachment_type === 'image' && (
                      <a
                        href={m.attachment_url}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 block max-w-xs sm:max-w-sm rounded-2xl overflow-hidden border border-slate-200 dark:border-zinc-800"
                      >
                        <img
                          src={m.attachment_url}
                          alt={m.attachment_name || 'Immagine'}
                          className="w-full h-auto object-cover max-h-80"
                        />
                      </a>
                    )}

                    {!m.is_deleted && m.attachment_url && m.attachment_type === 'audio' && (
                      <VoicePlayer src={m.attachment_url} />
                    )}

                    {!m.is_deleted && m.attachment_url && m.attachment_type === 'file' && (
                      <a
                        href={m.attachment_url}
                        download={m.attachment_name || true}
                        className="mt-2 inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-medium hover:border-indigo-400 transition"
                      >
                        <Paperclip className="w-3.5 h-3.5 text-indigo-500" />
                        {m.attachment_name || 'Scarica file'}
                      </a>
                    )}

                    {/* Reactions */}
                    {m.reactions && m.reactions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-1.5">
                        {m.reactions.map((r) => {
                          const reacted = r.userIds.includes(user.id);
                          return (
                            <button
                              key={r.emoji}
                              type="button"
                              onClick={() => toggleReaction(m.id, r.emoji)}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border cursor-pointer transition ${
                                reacted
                                  ? 'border-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                                  : 'border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900'
                              }`}
                            >
                              <span>{r.emoji}</span>
                              <span className="text-[11px] font-medium">{r.userIds.length}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Hover Quick Actions */}
                  {!m.is_deleted && (
                    <div className="opacity-0 group-hover:opacity-100 flex items-center gap-0.5 bg-white dark:bg-zinc-900 border border-slate-200 dark:border-zinc-700 rounded-xl p-0.5 shadow-sm transition">
                      {['👍', '❤️', '😂'].map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => toggleReaction(m.id, em)}
                          className="px-1.5 py-1 text-xs rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          {em}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => setReplyTo(m)}
                        title="Rispondi"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                      >
                        <Reply className="w-3.5 h-3.5" />
                      </button>
                      {!isOwn && (
                        <button
                          type="button"
                          onClick={() => handleReportMessage(m.id)}
                          title="Segnala all'amministratore"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {(isOwn || user.role === 'super_admin') && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMessageId(m.id);
                              setEditingContent(m.content || '');
                            }}
                            title="Modifica"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMessage(m.id)}
                            title="Elimina"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Typing indicator & Error banner */}
        {(typingList.length > 0 || sendError) && (
          <div className="px-6 pb-1 flex items-center justify-between text-xs">
            <span className="text-slate-400 italic">
              {typingList.length > 0 && `${typingList.join(', ')} sta scrivendo...`}
            </span>
            {sendError && (
              <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                <ShieldAlert className="w-3.5 h-3.5" />
                {sendError}
              </span>
            )}
          </div>
        )}

        {/* Composer */}
        <div className="p-3 sm:p-4 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-[0_-6px_20px_-6px_rgba(15,23,42,0.12)] dark:shadow-[0_-6px_20px_-6px_rgba(0,0,0,0.5)] shrink-0 z-10">
          {replyTo && (
            <div className="mb-2 flex items-center justify-between rounded-xl bg-slate-100 dark:bg-zinc-800 px-3 py-1.5 text-xs">
              <div className="truncate">
                <span className="text-slate-400">Risposta a </span>
                <span className="font-medium">{replyTo.display_name}: </span>
                <span className="text-slate-500">{replyTo.content}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="relative flex items-end gap-2 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 shadow-md shadow-slate-200/70 dark:shadow-black/40 p-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={
                activeWorkspace?.is_protected === 1
                  ? 'image/*'
                  : 'image/*,.pdf,.txt,.doc,.docx,.zip'
              }
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileUpload(f);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              disabled={composerDisabled}
              onClick={() => fileInputRef.current?.click()}
              title={
                activeWorkspace?.is_protected === 1 ? 'Invia immagine' : 'Allega immagine o file'
              }
              className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer disabled:opacity-50"
            >
              {activeWorkspace?.is_protected === 1 ? (
                <ImageIcon className="w-5 h-5" />
              ) : (
                <Paperclip className="w-5 h-5" />
              )}
            </button>

            <VoiceRecorder
              disabled={composerDisabled}
              onRecorded={async (blob) => {
                const file = new File([blob], `vocale-${Date.now()}.webm`, { type: blob.type });
                await handleFileUpload(file, true);
              }}
            />

            <textarea
              rows={1}
              disabled={composerDisabled}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                emitTyping(e.target.value.length > 0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (draft.trim()) sendMessage({ content: draft });
                }
              }}
              placeholder={
                isChannelLocked
                  ? 'Canale bloccato dall’amministratore (sola lettura)'
                  : quietHoursActive
                  ? 'Modalità Riposo attiva: scrittura disabilitata'
                  : activeChannel
                  ? `Scrivi un messaggio...`
                  : 'Seleziona un canale'
              }
              className="flex-1 bg-transparent resize-none py-2 px-1 text-sm focus:outline-none max-h-32"
            />

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowEmojiPicker((s) => !s)}
                className="p-2 rounded-xl text-slate-500 dark:text-zinc-400 hover:text-indigo-600 hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer"
              >
                <Smile className="w-5 h-5" />
              </button>
              {showEmojiPicker && (
                <div className="absolute bottom-12 right-0 z-20 rounded-2xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 p-2 shadow-xl flex gap-1">
                  {QUICK_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => {
                        setDraft((d) => d + em);
                        setShowEmojiPicker(false);
                      }}
                      className="p-1.5 text-lg rounded-lg hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!draft.trim() || composerDisabled}
              onClick={() => sendMessage({ content: draft })}
              className="p-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white transition cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </div>
        </div>
      </main>

      {/* Create Channel Modal */}
      {showCreateChannelModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">Crea Nuovo Canale</h3>
              <button
                type="button"
                onClick={() => setShowCreateChannelModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateChannel} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nome canale</label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="es. compiti-matematica"
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Descrizione (opzionale)</label>
                <input
                  type="text"
                  placeholder="Di cosa si parla in questo canale?"
                  value={newChannelDesc}
                  onChange={(e) => setNewChannelDesc(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                />
              </div>
              {channelError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">{channelError}</p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowCreateChannelModal(false)}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
                >
                  Crea Canale
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New DM Modal */}
      {showDmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-sm">Nuovo Messaggio Diretto</h3>
              <button
                type="button"
                onClick={() => setShowDmModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {members
                .filter((m) => m.id !== user.id)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => startDm(m.id)}
                    className="w-full flex items-center gap-3 p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-zinc-800 transition cursor-pointer text-left"
                  >
                    <div
                      className="h-8 w-8 rounded-full text-white text-xs font-semibold flex items-center justify-center"
                      style={{ backgroundColor: m.avatar_color }}
                    >
                      {m.display_name.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-sm font-medium">{m.display_name}</div>
                      <div className="text-xs text-slate-400">@{m.username}</div>
                    </div>
                  </button>
                ))}
              {members.filter((m) => m.id !== user.id).length === 0 && (
                <p className="text-xs text-slate-400 text-center py-4">
                  Nessun altro membro presente in questo spazio.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
