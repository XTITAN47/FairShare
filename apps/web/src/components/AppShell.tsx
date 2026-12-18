import { clsx } from 'clsx';
import { Activity, BarChart3, Bell, Home, LogOut, Moon, Plus, Sun, User, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { AddExpenseDialog } from '../features/AddExpenseDialog';
import { CreateGroupDialog } from '../features/CreateGroupDialog';
import { NotificationsPanel } from '../features/NotificationsPanel';
import { useAuth, useMe } from '../lib/auth';
import { colorFor } from '../lib/colors';
import { money } from '../lib/format';
import { useLiveUpdates } from '../lib/live';
import { useNotifications, useSummary } from '../lib/queries';
import { useThemeToggle } from '../lib/theme';
import { OfflineBanner } from './OfflineBanner';
import { Avatar } from './ui/misc';

const nav = [
    { to: '/', label: 'Home', icon: Home, end: true },
    { to: '/groups', label: 'Groups', icon: Users },
    { to: '/activity', label: 'Activity', icon: Activity },
    { to: '/analysis', label: 'Analysis', icon: BarChart3 }
];
// Profile is not a tab: it lives in the account menu (sidebar bottom on wide screens, avatar on phones).

export function Logo({ className }: { className?: string }) {
    return (
        <span className={clsx('inline-flex items-center gap-2 font-display font-bold tracking-tight', className)}>
            <LogoMark className="h-8 w-8" />
            <span>FairShare</span>
        </span>
    );
}

/** The split coin: one coin, two fair halves (brand violet + owed green). */
export function LogoMark({ className, left = 'var(--color-brand)', right = 'var(--color-owed)' }: { className?: string; left?: string; right?: string }) {
    return (
        <svg viewBox="0 0 64 64" className={clsx('shrink-0', className)} aria-hidden>
            <path d="M30 6a26 26 0 0 0 0 52z" fill={left} />
            <path d="M34 6a26 26 0 0 1 0 52z" fill={right} />
        </svg>
    );
}

function ThemeButton({ className }: { className?: string }) {
    const { dark, toggle } = useThemeToggle();
    return (
        <button
            onClick={toggle}
            className={clsx('rounded-xl border border-border bg-surface p-2 text-fg transition hover:bg-surface-2', className)}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
            {dark ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </button>
    );
}

function BellButton({ unread, onClick }: { unread: number; onClick: () => void }) {
    return (
        <button
            onClick={onClick}
            className="relative rounded-xl border border-border bg-surface p-2 text-fg transition hover:bg-surface-2"
            aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        >
            <Bell className="h-5 w-5" />
            {unread > 0 && <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-owe" />}
        </button>
    );
}

/** Account menu: profile, theme and sign out, in one predictable place (sidebar bottom on wide screens, avatar on phones). */
function AccountMenu({ open, onClose, placement }: { open: boolean; onClose: () => void; placement: 'sidebar' | 'sheet' }) {
    const me = useMe();
    const { signOut } = useAuth();
    const { dark, toggle } = useThemeToggle();
    const navigate = useNavigate();

    useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;
    const item = 'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] transition hover:bg-surface-2';
    return (
        <>
            <div className={clsx('fixed inset-0 z-40', placement === 'sheet' && 'bg-black/40')} onClick={onClose} aria-hidden />
            <div
                role="menu"
                aria-label="Account"
                className={clsx(
                    'z-50 flex flex-col rounded-2xl border border-border bg-surface p-1.5 shadow-pop animate-up',
                    placement === 'sidebar' ? 'absolute bottom-20 left-3 w-60' : 'pb-safe fixed inset-x-2 bottom-2'
                )}
            >
                <div className="px-3 py-2.5 text-sm text-muted">
                    <p className="font-semibold text-fg">{me.name}</p>
                    <p className="truncate">{me.email ?? me.phone}</p>
                </div>
                <button
                    role="menuitem"
                    className={item}
                    onClick={() => {
                        onClose();
                        void navigate('/profile');
                    }}
                >
                    <User className="h-4 w-4" /> Profile and settings
                </button>
                <button role="menuitem" className={item} onClick={toggle}>
                    {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />} Appearance: {dark ? 'Dark' : 'Light'}
                </button>
                <div className="mx-2 my-1 h-px bg-border" />
                <button
                    role="menuitem"
                    className={clsx(item, 'font-semibold text-owe')}
                    onClick={() => {
                        onClose();
                        void signOut();
                    }}
                >
                    <LogOut className="h-4 w-4" /> Sign out
                </button>
            </div>
        </>
    );
}

export function AppShell() {
    const me = useMe();
    useLiveUpdates(me.id);
    const [creating, setCreating] = useState(false);
    const [adding, setAdding] = useState(false);
    const [notesOpen, setNotesOpen] = useState(false);
    const [menu, setMenu] = useState<null | 'sidebar' | 'sheet'>(null);
    const unread = useNotifications().data?.unread ?? 0;
    const groups = useSummary().data?.groups.filter((g) => !g.archived) ?? [];
    const { pathname } = useLocation();
    const navigate = useNavigate();
    const groupMatch = /^\/groups\/([^/]+)/.exec(pathname);
    const inGroup = !!groupMatch;
    const wide = pathname === '/' || pathname === '/groups' || pathname.startsWith('/analysis');

    // Inside a group "Add expense" goes straight to its form; elsewhere it asks which group.
    const addExpense = () => {
        if (groupMatch) void navigate(`/groups/${groupMatch[1]}/expenses/new`);
        else setAdding(true);
    };

    return (
        <div className="min-h-dvh md:grid md:grid-cols-[84px_1fr] lg:grid-cols-[252px_1fr]">
            {/* Sidebar: tablets (icon rail), desktop and the Windows app */}
            <aside className="sticky top-0 hidden h-dvh flex-col border-r border-border bg-surface px-3 py-4 md:flex">
                <div className="flex items-center justify-between px-1 pb-5">
                    <Link to="/" aria-label="FairShare home">
                        <Logo className="text-lg [&>span:last-child]:hidden lg:[&>span:last-child]:inline" />
                    </Link>
                </div>
                <button
                    onClick={addExpense}
                    className="mb-4 flex h-11 items-center justify-center gap-2 rounded-xl bg-brand px-3 text-[15px] font-semibold text-brand-fg shadow-[0_8px_22px_-6px] shadow-brand/50 transition hover:brightness-110"
                >
                    <Plus className="h-5 w-5" strokeWidth={2.5} />
                    <span className="hidden lg:inline">Add expense</span>
                </button>
                <nav className="flex flex-col gap-1" aria-label="Main">
                    {nav.map((n) => (
                        <NavLink
                            key={n.to}
                            to={n.to}
                            end={n.end}
                            aria-label={n.label}
                            className={({ isActive }) =>
                                clsx(
                                    'flex items-center justify-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition lg:justify-start',
                                    isActive ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-muted hover:bg-surface-2 hover:text-fg'
                                )
                            }
                        >
                            <n.icon className="h-5 w-5" />
                            <span className="hidden lg:inline">{n.label}</span>
                        </NavLink>
                    ))}
                </nav>

                <div className="mt-6 hidden min-h-0 flex-col gap-0.5 overflow-y-auto lg:flex">
                    <div className="flex items-center justify-between px-3 pb-1.5 text-xs font-semibold tracking-wide text-muted">
                        GROUPS
                        <button onClick={() => setCreating(true)} className="rounded-md p-1 hover:bg-surface-2 hover:text-fg" aria-label="New group">
                            <Plus className="h-4 w-4" />
                        </button>
                    </div>
                    {groups.map((g) => (
                        <NavLink
                            key={g.id}
                            to={`/groups/${g.id}`}
                            className={({ isActive }) => clsx('flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition', isActive ? 'bg-surface-2 font-semibold' : 'hover:bg-surface-2')}
                        >
                            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px] bg-brand" style={{ background: colorFor(g.id) }} />
                            <span className="min-w-0 flex-1 truncate">{g.name}</span>
                            <span className={clsx('text-xs font-semibold tabular', g.myBalance > 0 ? 'text-owed' : g.myBalance < 0 ? 'text-owe' : 'text-subtle')}>
                                {g.myBalance === 0 ? '✓' : `${g.myBalance > 0 ? '+' : '−'}${money(g.myBalance, g.currency)}`}
                            </span>
                        </NavLink>
                    ))}
                </div>

                <div className="relative mt-auto pt-3">
                    <div className="mb-2 hidden items-center gap-2 px-1 lg:flex">
                        <ThemeButton />
                        <BellButton unread={unread} onClick={() => setNotesOpen(true)} />
                    </div>
                    <div className="mb-2 flex flex-col items-center gap-2 lg:hidden">
                        <ThemeButton />
                        <BellButton unread={unread} onClick={() => setNotesOpen(true)} />
                    </div>
                    <button
                        onClick={() => setMenu('sidebar')}
                        aria-haspopup="menu"
                        aria-expanded={menu === 'sidebar'}
                        aria-label="Account menu"
                        className="flex w-full items-center justify-center gap-3 rounded-2xl border border-border bg-surface-2 p-2 text-left transition hover:border-brand lg:justify-start"
                    >
                        <Avatar name={me.name} src={me.avatarUrl} size="md" />
                        <span className="hidden min-w-0 text-sm lg:block">
                            <span className="block truncate font-semibold">{me.name}</span>
                            <span className="block truncate text-xs text-muted">Account and sign out</span>
                        </span>
                    </button>
                    <AccountMenu open={menu === 'sidebar'} onClose={() => setMenu(null)} placement="sidebar" />
                </div>
            </aside>

            <div className="flex min-h-dvh min-w-0 flex-col">
                {/* Top bar on phones (group pages draw their own) */}
                {!inGroup && (
                    <header className="pt-safe sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-bg/85 px-4 py-3 backdrop-blur md:hidden">
                        <Link to="/" className="mr-auto" aria-label="FairShare home">
                            <Logo />
                        </Link>
                        <ThemeButton />
                        <BellButton unread={unread} onClick={() => setNotesOpen(true)} />
                        <button onClick={() => setMenu('sheet')} aria-haspopup="menu" aria-expanded={menu === 'sheet'} aria-label="Account menu" className="rounded-full">
                            <Avatar name={me.name} src={me.avatarUrl} size="md" />
                        </button>
                    </header>
                )}

                <OfflineBanner />
                <main className={clsx('mx-auto w-full flex-1 px-4 pt-4 pb-28 md:px-8 md:pt-8 md:pb-12', wide ? 'max-w-6xl' : 'max-w-3xl')}>
                    <Outlet context={{ openCreateGroup: () => setCreating(true), openAddExpense: addExpense }} />
                </main>

                {/* Bottom tabs on phones, with the main action in the middle */}
                <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 items-end border-t border-border bg-surface/95 backdrop-blur md:hidden" aria-label="Main">
                    {nav.slice(0, 2).map((n) => (
                        <TabLink key={n.to} {...n} />
                    ))}
                    <div className="flex justify-center">
                        <button
                            onClick={addExpense}
                            aria-label="Add expense"
                            className="-mt-6 flex h-14 w-14 items-center justify-center rounded-[20px] border-4 border-bg bg-brand text-brand-fg shadow-[0_8px_22px_-6px] shadow-brand/60"
                        >
                            <Plus className="h-6 w-6" strokeWidth={2.6} />
                        </button>
                    </div>
                    {nav.slice(2).map((n) => (
                        <TabLink key={n.to} {...n} />
                    ))}
                </nav>
                <AccountMenu open={menu === 'sheet'} onClose={() => setMenu(null)} placement="sheet" />
            </div>

            <CreateGroupDialog open={creating} onOpenChange={setCreating} />
            <AddExpenseDialog
                open={adding}
                onOpenChange={setAdding}
                onCreateGroup={() => {
                    setAdding(false);
                    setCreating(true);
                }}
            />
            <NotificationsPanel open={notesOpen} onOpenChange={setNotesOpen} />
        </div>
    );
}

function TabLink({ to, label, icon: Icon, end }: (typeof nav)[number]) {
    return (
        <NavLink to={to} end={end} className={({ isActive }) => clsx('flex flex-col items-center gap-0.5 pt-2 text-[11px] font-medium', isActive ? 'text-brand' : 'text-subtle')}>
            <Icon className="h-6 w-6" />
            {label}
        </NavLink>
    );
}

export interface ShellContext {
    openCreateGroup: () => void;
    openAddExpense: () => void;
}
