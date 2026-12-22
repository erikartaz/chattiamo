import { useEffect, useState } from 'react';
import { api } from './api';
import { User } from './types';
import { useTheme } from './components/ThemeToggle';
import { LoginView } from './components/LoginView';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { ChatApp } from './components/ChatApp';
import { AdminConsole } from './components/AdminConsole';

export function App() {
  const { dark, toggle } = useTheme();
  const [user, setUser] = useState<User | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  useEffect(() => {
    api<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingAuth(false));
  }, []);

  async function handleLogout() {
    await api('/api/auth/logout', { method: 'POST' });
    setUser(null);
    setShowAdmin(false);
  }

  if (checkingAuth) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-zinc-950 text-sm text-slate-400">
        Caricamento...
      </div>
    );
  }

  if (!user) {
    return <LoginView onLogin={(u) => setUser(u)} dark={dark} onToggleTheme={toggle} />;
  }

  return (
    <div className="h-screen flex flex-col">
      {showAdmin && user.role === 'super_admin' ? (
        <AdminConsole onClose={() => setShowAdmin(false)} />
      ) : (
        <ChatApp
          user={user}
          dark={dark}
          onToggleTheme={toggle}
          onOpenAdmin={() => setShowAdmin(true)}
          onOpenPasswordModal={() => setShowPasswordModal(true)}
          onLogout={handleLogout}
        />
      )}

      {(user.must_change_password === 1 || showPasswordModal) && (
        <ChangePasswordModal
          forced={user.must_change_password === 1}
          onDone={() => {
            setUser({ ...user, must_change_password: 0 });
            setShowPasswordModal(false);
          }}
          onCancel={() => setShowPasswordModal(false)}
        />
      )}
    </div>
  );
}

export default App;
