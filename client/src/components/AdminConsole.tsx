import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  Database,
  Hash,
  KeyRound,
  Layers,
  Lock,
  Plus,
  Shield,
  Trash2,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { BannedWord, Report, User, Workspace } from '../types';

type Tab = 'users' | 'workspaces' | 'moderation' | 'system';

export function AdminConsole({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('users');
  const [users, setUsers] = useState<User[]>([]);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [bannedWords, setBannedWords] = useState<BannedWord[]>([]);
  const [systemInfo, setSystemInfo] = useState<{
    stats: {
      users: number;
      workspaces: number;
      messages: number;
      pendingReports: number;
      dbSizeBytes: number;
      uploadsSizeBytes: number;
    };
    auditLogs: Array<{
      id: string;
      actor_username: string | null;
      action: string;
      details: string | null;
      created_at: string;
    }>;
  } | null>(null);

  // Create user form
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'super_admin'>('member');
  const [newUserWs, setNewUserWs] = useState<string[]>([]);
  const [userError, setUserError] = useState('');

  // Create workspace form
  const [newWsName, setNewWsName] = useState('');
  const [newWsDesc, setNewWsDesc] = useState('');
  const [newWsProtected, setNewWsProtected] = useState(true);

  // New channel inputs per workspace
  const [channelNames, setChannelNames] = useState<Record<string, string>>({});
  // New banned word
  const [newWord, setNewWord] = useState('');

  async function loadAll() {
    const [uRes, wRes, rRes, bwRes, sRes] = await Promise.all([
      api<{ users: User[] }>('/api/admin/users'),
      api<{ workspaces: Workspace[] }>('/api/admin/workspaces'),
      api<{ reports: Report[] }>('/api/admin/reports'),
      api<{ words: BannedWord[] }>('/api/admin/banned-words'),
      api<typeof systemInfo>('/api/admin/system'),
    ]);
    setUsers(uRes.users);
    setWorkspaces(wRes.workspaces);
    setReports(rRes.reports);
    setBannedWords(bwRes.words);
    setSystemInfo(sRes);
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setUserError('');
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUsername,
          displayName: newDisplayName,
          password: newPassword,
          role: newRole,
          workspaceIds: newUserWs,
        }),
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setNewUserWs([]);
      await loadAll();
    } catch (err) {
      setUserError(err instanceof Error ? err.message : 'Errore creazione utente');
    }
  }

  async function toggleUserWorkspace(user: User, wsId: string) {
    const current = user.workspaceIds || [];
    const next = current.includes(wsId)
      ? current.filter((id) => id !== wsId)
      : [...current, wsId];
    await api(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ workspaceIds: next }),
    });
    await loadAll();
  }

  async function handleResetPassword(user: User) {
    const temp = window.prompt(
      `Inserisci una nuova password temporanea per @${user.username} (min 6 caratteri):`
    );
    if (!temp) return;
    try {
      await api(`/api/admin/users/${user.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword: temp }),
      });
      alert(`Password aggiornata! Al prossimo accesso @${user.username} dovrà cambiarla.`);
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Errore');
    }
  }

  async function toggleSuspend(user: User) {
    await api(`/api/admin/users/${user.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isSuspended: !user.is_suspended }),
    });
    await loadAll();
  }

  async function handleDeleteUser(user: User) {
    if (!window.confirm(`Eliminare definitivamente l'utente @${user.username}?`)) return;
    await api(`/api/admin/users/${user.id}`, { method: 'DELETE' });
    await loadAll();
  }

  async function handleCreateWorkspace(e: React.FormEvent) {
    e.preventDefault();
    if (!newWsName.trim()) return;
    await api('/api/admin/workspaces', {
      method: 'POST',
      body: JSON.stringify({
        name: newWsName,
        description: newWsDesc,
        isProtected: newWsProtected,
        allowDm: true,
        allowExternalLinks: !newWsProtected,
        wordFilterEnabled: newWsProtected,
      }),
    });
    setNewWsName('');
    setNewWsDesc('');
    await loadAll();
  }

  async function updateWorkspacePolicy(ws: Workspace, patch: Partial<Workspace>) {
    await api(`/api/admin/workspaces/${ws.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    await loadAll();
  }

  async function handleCreateChannel(wsId: string) {
    const name = (channelNames[wsId] || '').trim();
    if (!name) return;
    await api(`/api/admin/workspaces/${wsId}/channels`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    setChannelNames((prev) => ({ ...prev, [wsId]: '' }));
    await loadAll();
  }

  async function handleToggleLockChannel(channelId: string, currentlyLocked: number | undefined) {
    await api(`/api/admin/channels/${channelId}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_locked: !currentlyLocked }),
    });
    await loadAll();
  }

  async function handleDeleteChannel(channelId: string, channelName: string) {
    if (!window.confirm(`Eliminare definitivamente il canale #${channelName} e tutti i suoi messaggi?`)) {
      return;
    }
    await api(`/api/admin/channels/${channelId}`, { method: 'DELETE' });
    await loadAll();
  }

  async function handleReportAction(
    reportId: string,
    action: 'dismiss' | 'delete_message' | 'suspend_author'
  ) {
    await api(`/api/admin/reports/${reportId}`, {
      method: 'PATCH',
      body: JSON.stringify({ action }),
    });
    await loadAll();
  }

  async function handleAddBannedWord(e: React.FormEvent) {
    e.preventDefault();
    if (!newWord.trim()) return;
    await api('/api/admin/banned-words', {
      method: 'POST',
      body: JSON.stringify({ word: newWord }),
    });
    setNewWord('');
    await loadAll();
  }

  function formatBytes(bytes: number) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  const pendingCount = reports.filter((r) => r.status === 'pending').length;

  return (
    <div className="flex-1 flex flex-col h-full bg-slate-50 dark:bg-zinc-950 overflow-hidden">
      {/* Header */}
      <header className="h-14 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-md shadow-slate-200/60 dark:shadow-black/40 px-4 sm:px-6 flex items-center justify-between shrink-0 z-10">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-sm font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Torna alla chat
          </button>
          <div className="h-5 w-px bg-slate-200 dark:bg-zinc-800" />
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
            <h1 className="font-semibold text-sm sm:text-base">Consolle di Amministrazione</h1>
          </div>
        </div>
      </header>

      {/* Tabs */}
      <div className="border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-4 sm:px-6 flex gap-1 overflow-x-auto shrink-0">
        {[
          { id: 'users' as Tab, label: 'Utenti', icon: Users },
          { id: 'workspaces' as Tab, label: 'Workspaces & Canali', icon: Layers },
          {
            id: 'moderation' as Tab,
            label: `Moderazione${pendingCount ? ` (${pendingCount})` : ''}`,
            icon: AlertTriangle,
          },
          { id: 'system' as Tab, label: 'Sistema & Log', icon: Database },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition cursor-pointer whitespace-nowrap ${
                active
                  ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                  : 'border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-5xl mx-auto space-y-6">
          {tab === 'users' && (
            <>
              <form
                onSubmit={handleCreateUser}
                className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 p-5 space-y-4"
              >
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <UserPlus className="w-4 h-4 text-indigo-600" />
                  Crea Nuovo Account (accesso riservato)
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Username (es. sofia)"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Nome visualizzato (es. Sofia)"
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    required
                    minLength={6}
                    placeholder="Password iniziale (min 6)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'member' | 'super_admin')}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  >
                    <option value="member">Utente Standard</option>
                    <option value="super_admin">Amministratore</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                    Assegna ai Workspaces:
                  </span>
                  {workspaces.map((ws) => {
                    const checked = newUserWs.includes(ws.id);
                    return (
                      <label
                        key={ws.id}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border text-xs font-medium cursor-pointer transition ${
                          checked
                            ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300'
                            : 'border-slate-200 dark:border-zinc-700 text-slate-600 dark:text-zinc-400'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="hidden"
                          checked={checked}
                          onChange={() =>
                            setNewUserWs((prev) =>
                              checked ? prev.filter((id) => id !== ws.id) : [...prev, ws.id]
                            )
                          }
                        />
                        {checked && <Check className="w-3 h-3" />}
                        {ws.name}
                      </label>
                    );
                  })}
                </div>

                {userError && <p className="text-xs text-rose-500">{userError}</p>}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Crea Utente
                  </button>
                </div>
              </form>

              <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 overflow-hidden">
                <div className="divide-y divide-slate-100 dark:divide-zinc-800">
                  {users.map((u) => (
                    <div
                      key={u.id}
                      className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className="h-10 w-10 rounded-full text-white font-semibold text-sm flex items-center justify-center shrink-0"
                          style={{ backgroundColor: u.avatar_color }}
                        >
                          {u.display_name.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-sm">{u.display_name}</span>
                            <span className="text-xs text-slate-400">@{u.username}</span>
                            {u.role === 'super_admin' && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300">
                                Admin
                              </span>
                            )}
                            {u.is_suspended === 1 && (
                              <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300">
                                Sospeso
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-1.5">
                            {workspaces.map((ws) => {
                              const active = (u.workspaceIds || []).includes(ws.id);
                              return (
                                <button
                                  key={ws.id}
                                  type="button"
                                  onClick={() => toggleUserWorkspace(u, ws.id)}
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium border cursor-pointer transition ${
                                    active
                                      ? 'border-indigo-500/50 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300'
                                      : 'border-slate-200 dark:border-zinc-700 text-slate-400 hover:text-slate-600'
                                  }`}
                                >
                                  {active ? '✓ ' : '+ '}
                                  {ws.name}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() => handleResetPassword(u)}
                          title="Reset password"
                          className="p-2 rounded-xl border border-slate-200 dark:border-zinc-700 hover:bg-slate-100 dark:hover:bg-zinc-800 text-slate-600 dark:text-zinc-300 cursor-pointer"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        {u.role !== 'super_admin' && (
                          <>
                            <button
                              type="button"
                              onClick={() => toggleSuspend(u)}
                              title={u.is_suspended ? 'Riattiva utente' : 'Sospendi utente'}
                              className={`p-2 rounded-xl border cursor-pointer ${
                                u.is_suspended
                                  ? 'border-emerald-300 text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                                  : 'border-amber-300 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                              }`}
                            >
                              <Ban className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              title="Elimina utente"
                              className="p-2 rounded-xl border border-rose-200 dark:border-rose-900/60 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {tab === 'workspaces' && (
            <>
              <form
                onSubmit={handleCreateWorkspace}
                className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 p-5 space-y-4"
              >
                <div className="font-semibold text-sm">Crea Nuovo Workspace (Spazio isolato)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Nome (es. Classe 4B)"
                    value={newWsName}
                    onChange={(e) => setNewWsName(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    placeholder="Descrizione breve"
                    value={newWsDesc}
                    onChange={(e) => setNewWsDesc(e.target.value)}
                    className="rounded-xl border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newWsProtected}
                      onChange={(e) => setNewWsProtected(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Spazio Protetto (per minori: filtro parole, solo immagini/vocali, no link)</span>
                  </label>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    Crea Workspace
                  </button>
                </div>
              </form>

              <div className="space-y-4">
                {workspaces.map((ws) => (
                  <div
                    key={ws.id}
                    className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="font-semibold text-base">{ws.name}</h3>
                          {ws.is_protected === 1 ? (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                              Spazio Protetto
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-300">
                              Standard / Team
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-zinc-400">{ws.description}</p>
                      </div>
                    </div>

                    {/* Policy toggles */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-zinc-800">
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ws.allow_dm === 1}
                          onChange={(e) =>
                            updateWorkspacePolicy(ws, { allow_dm: e.target.checked ? 1 : 0 })
                          }
                        />
                        Consenti Messaggi Diretti (DM)
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ws.allow_external_links === 1}
                          onChange={(e) =>
                            updateWorkspacePolicy(ws, {
                              allow_external_links: e.target.checked ? 1 : 0,
                            })
                          }
                        />
                        Consenti Link Esterni
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ws.word_filter_enabled === 1}
                          onChange={(e) =>
                            updateWorkspacePolicy(ws, {
                              word_filter_enabled: e.target.checked ? 1 : 0,
                            })
                          }
                        />
                        Filtro Parole Vietate
                      </label>
                      <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ws.quiet_hours_enabled === 1}
                          onChange={(e) =>
                            updateWorkspacePolicy(ws, {
                              quiet_hours_enabled: e.target.checked ? 1 : 0,
                            })
                          }
                        />
                        Modalità Riposo ({ws.quiet_hours_start}-{ws.quiet_hours_end})
                      </label>
                    </div>

                    {/* Channels */}
                    <div className="pt-2 border-t border-slate-100 dark:border-zinc-800">
                      <div className="text-xs font-medium text-slate-500 dark:text-zinc-400 mb-2">
                        Canali in questo Workspace:
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(ws.channels || []).map((ch) => (
                          <span
                            key={ch.id}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border ${
                              ch.is_locked === 1
                                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-zinc-800 border-transparent'
                            }`}
                          >
                            <Hash className="w-3 h-3 text-slate-400" />
                            <span>{ch.name}</span>
                            <button
                              type="button"
                              onClick={() => handleToggleLockChannel(ch.id, ch.is_locked)}
                              title={ch.is_locked === 1 ? 'Sblocca canale' : 'Blocca canale (sola lettura)'}
                              className="ml-1 p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            >
                              {ch.is_locked === 1 ? (
                                <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                              ) : (
                                <Unlock className="w-3 h-3 text-slate-400" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteChannel(ch.id, ch.name)}
                              title="Elimina canale"
                              className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="text"
                            placeholder="nuovo-canale"
                            value={channelNames[ws.id] || ''}
                            onChange={(e) =>
                              setChannelNames((p) => ({ ...p, [ws.id]: e.target.value }))
                            }
                            className="w-32 rounded-lg border border-slate-200 dark:border-zinc-700 bg-slate-50 dark:bg-zinc-950 px-2.5 py-1 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => handleCreateChannel(ws.id)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-xs font-medium cursor-pointer"
                          >
                            + Aggiungi
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {tab === 'moderation' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 space-y-3">
                <h2 className="font-semibold text-sm">Segnalazioni degli utenti</h2>
                {reports.length === 0 ? (
                  <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-8 text-center text-sm text-slate-500">
                    Nessuna segnalazione presente.
                  </div>
                ) : (
                  reports.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 space-y-2"
                    >
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>
                          <strong>{r.reporter_name}</strong> ha segnalato{' '}
                          <strong>{r.author_display_name}</strong> in <em>{r.workspace_name}</em>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-medium ${
                            r.status === 'pending'
                              ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                              : 'bg-slate-100 text-slate-500 dark:bg-zinc-800 dark:text-zinc-400'
                          }`}
                        >
                          {r.status}
                        </span>
                      </div>
                      <div className="rounded-xl bg-slate-50 dark:bg-zinc-950 p-3 text-sm">
                        {r.is_deleted ? <em>Messaggio eliminato</em> : r.message_content}
                      </div>
                      <div className="text-xs text-slate-500">Motivo: {r.reason}</div>
                      {r.status === 'pending' && (
                        <div className="flex flex-wrap gap-2 pt-2">
                          <button
                            type="button"
                            onClick={() => handleReportAction(r.id, 'dismiss')}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 text-xs font-medium cursor-pointer"
                          >
                            Ignora
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReportAction(r.id, 'delete_message')}
                            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium cursor-pointer"
                          >
                            Elimina Messaggio
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReportAction(r.id, 'suspend_author')}
                            className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium cursor-pointer"
                          >
                            Elimina & Sospendi Autore
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-3">
                <h2 className="font-semibold text-sm">Filtro Parole Vietate</h2>
                <form onSubmit={handleAddBannedWord} className="flex gap-2">
                  <input
                    type="text"
                    placeholder="Aggiungi parola..."
                    value={newWord}
                    onChange={(e) => setNewWord(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-sm font-medium cursor-pointer"
                  >
                    +
                  </button>
                </form>
                <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-3 flex flex-wrap gap-2">
                  {bannedWords.length === 0 ? (
                    <span className="text-xs text-slate-400">Nessuna parola configurata</span>
                  ) : (
                    bannedWords.map((w) => (
                      <span
                        key={w.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-zinc-800 text-xs"
                      >
                        {w.word}
                        <button
                          type="button"
                          onClick={async () => {
                            await api(`/api/admin/banned-words/${w.id}`, { method: 'DELETE' });
                            await loadAll();
                          }}
                          className="text-slate-400 hover:text-rose-500 cursor-pointer"
                        >
                          ×
                        </button>
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'system' && systemInfo && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {[
                  { label: 'Utenti totali', value: systemInfo.stats.users },
                  { label: 'Messaggi attivi', value: systemInfo.stats.messages },
                  { label: 'Dimensione DB', value: formatBytes(systemInfo.stats.dbSizeBytes) },
                  { label: 'Spazio Allegati', value: formatBytes(systemInfo.stats.uploadsSizeBytes) },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 p-4"
                  >
                    <div className="text-xs text-slate-500 dark:text-zinc-400">{stat.label}</div>
                    <div className="text-xl font-semibold mt-1">{stat.value}</div>
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-lg shadow-slate-200/70 dark:shadow-black/50 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-100 dark:border-zinc-800 font-semibold text-sm">
                  Audit Log (ultime 50 azioni)
                </div>
                <div className="divide-y divide-slate-100 dark:divide-zinc-800 max-h-96 overflow-y-auto">
                  {systemInfo.auditLogs.map((log) => (
                    <div key={log.id} className="px-4 py-2.5 text-xs flex items-center justify-between gap-4">
                      <div>
                        <span className="font-mono font-medium text-indigo-600 dark:text-indigo-400">
                          {log.action}
                        </span>{' '}
                        <span className="text-slate-500">da @{log.actor_username || 'sistema'}</span>
                        {log.details && <span className="text-slate-400"> — {log.details}</span>}
                      </div>
                      <span className="text-slate-400 shrink-0">{log.created_at}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
