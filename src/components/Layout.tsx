import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Sun, Building2, KanbanSquare, ArrowLeftRight, Settings, Search, PanelLeftClose, PanelLeft, Moon, Menu, LogOut } from 'lucide-react';
import { api } from '../lib/api';
import { cn } from './ui';

const NAV = [
  { to: '/', label: 'Today', icon: Sun, end: true },
  { to: '/prospects', label: 'Prospects', icon: Building2 },
  { to: '/pipeline', label: 'Pipeline', icon: KanbanSquare },
  { to: '/import', label: 'Import / Export', icon: ArrowLeftRight },
  { to: '/settings', label: 'Settings', icon: Settings },
];

function GlobalSearch({ onDone }: { onDone?: () => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState('');
  const nav = useNavigate();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 180);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);
  const { data = [] } = useQuery({ queryKey: ['search', debounced], queryFn: () => api<any[]>(`/search?q=${encodeURIComponent(debounced)}`), enabled: debounced.trim().length >= 2 });
  const go = (r: any) => {
    nav(`/p/${r.prospect_id}${r.tab ? `/${r.tab}` : ''}`);
    setQ('');
    setOpen(false);
    onDone?.();
  };
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-2 top-2 size-4 text-muted" />
      <input
        ref={ref}
        value={q}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === 'Enter' && data[0] && go(data[0])}
        placeholder="Search…  ⌘K"
        className="h-8 w-full rounded-md border border-line bg-bg pl-7 pr-2 text-[13px] placeholder:text-muted focus:border-accent focus:outline-none"
      />
      {open && debounced.length >= 2 && (
        <div className="absolute left-0 top-9 z-40 max-h-96 w-80 overflow-y-auto rounded-lg border border-line bg-bg p-1 shadow-xl">
          {data.length === 0 && <div className="p-3 text-xs text-muted">No matches</div>}
          {data.map((r) => (
            <button key={`${r.type}-${r.id}`} onMouseDown={() => go(r)} className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left hover:bg-surface">
              <span className="truncate text-[13px]">{r.title}</span>
              <span className="truncate text-[11px] text-muted">
                {r.type} · {r.subtitle}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Layout() {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('nav') === 'collapsed');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    localStorage.setItem('nav', collapsed ? 'collapsed' : 'open');
  }, [collapsed]);
  const toggleTheme = () => {
    const d = !dark;
    setDark(d);
    document.documentElement.classList.toggle('dark', d);
    localStorage.setItem('theme', d ? 'dark' : 'light');
  };

  const { data: authMode } = useQuery({ queryKey: ['auth-mode'], queryFn: () => fetch('/api/auth').then((r) => r.json()).then((j) => j.mode as string), staleTime: Infinity });
  const signOut = async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    location.reload();
  };

  const sidebar = (
    <div className="flex h-full flex-col gap-3 p-3">
      <div className="flex items-center gap-2 px-1">
        <div className="grid size-6 place-items-center rounded-md bg-accent text-[11px] font-bold text-accent-fg">B</div>
        {!collapsed && <div className="font-semibold tracking-tight">Banky Pipeline</div>}
        <button onClick={() => setCollapsed(!collapsed)} className="ml-auto hidden rounded p-1 text-muted hover:bg-surface-2 md:block" aria-label="Toggle sidebar">
          {collapsed ? <PanelLeft className="size-4" /> : <PanelLeftClose className="size-4" />}
        </button>
      </div>
      {!collapsed && <GlobalSearch onDone={() => setMobileOpen(false)} />}
      <nav className="flex flex-col gap-0.5">
        {NAV.map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            onClick={() => setMobileOpen(false)}
            title={n.label}
            className={({ isActive }) => cn('flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-surface-2 hover:text-fg', isActive && 'bg-surface-2 font-medium text-fg')}
          >
            <n.icon className="size-4 shrink-0" />
            {!collapsed && n.label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto">
        <button onClick={toggleTheme} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">
          {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
          {!collapsed && (dark ? 'Light mode' : 'Dark mode')}
        </button>
        {authMode === 'password' && (
          <button onClick={signOut} className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] text-muted hover:bg-surface-2 hover:text-fg">
            <LogOut className="size-4" />
            {!collapsed && 'Sign out'}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-full">
      <aside className={cn('hidden shrink-0 border-r border-line bg-surface md:block', collapsed ? 'w-14' : 'w-60')}>{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-black/30 md:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-64 border-r border-line bg-surface" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-30 flex items-center gap-2 border-b border-line bg-bg/90 px-3 py-2 backdrop-blur md:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded p-1 hover:bg-surface" aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <span className="font-semibold">Banky Pipeline</span>
        </div>
        <Outlet />
      </main>
    </div>
  );
}

export function Page({ title, subtitle, actions, children, wide }: { title: React.ReactNode; subtitle?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className={cn('mx-auto px-4 py-5 md:px-8 md:py-6', wide ? 'max-w-none' : 'max-w-6xl')}>
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          {subtitle && <div className="text-[13px] text-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}
