import { Moon, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';

export function useTheme() {
  const [dark, setDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('chattiamo_theme');
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) {
      root.classList.add('dark');
      localStorage.setItem('chattiamo_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('chattiamo_theme', 'light');
    }
  }, [dark]);

  return { dark, toggle: () => setDark((d) => !d) };
}

export function ThemeToggle({
  dark,
  onToggle,
  compact = false,
}: {
  dark: boolean;
  onToggle: () => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      title={dark ? 'Passa al tema chiaro' : 'Passa al tema scuro'}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer ${
        compact ? 'h-9 w-9' : 'px-3 py-2 text-sm font-medium'
      }`}
    >
      {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-600" />}
      {!compact && <span>{dark ? 'Chiaro' : 'Scuro'}</span>}
    </button>
  );
}
