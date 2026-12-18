import { clsx } from 'clsx';
import { ArrowLeft, BarChart3, MessageCircle, Plus, Settings2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Button } from '../components/ui/button';
import { Avatar, Badge, Empty, Skeleton } from '../components/ui/misc';
import { BalancesTab } from '../features/group/BalancesTab';
import { ChatPanel } from '../features/group/ChatPanel';
import { ExpensesTab } from '../features/group/ExpensesTab';
import { GroupSettingsDialog } from '../features/group/GroupSettingsDialog';
import { InviteDialog } from '../features/group/InviteDialog';
import { MembersTab } from '../features/group/MembersTab';
import { ApiError } from '../lib/api';
import { money } from '../lib/format';
import { useGroup, useSummary } from '../lib/queries';
import type { GroupDetail, Member } from '../lib/types';
import { GroupBadge } from '../features/GroupCard';

type Tab = 'expenses' | 'balances' | 'members';

export interface GroupContext {
    group: GroupDetail;
    me: Member;
    memberName: (id: string) => string;
    canManage: boolean;
    /** Opens the group chat, optionally with an expense attached. */
    openChat: (expenseId?: string) => void;
}

export default function GroupPage() {
    const { groupId = '' } = useParams();
    const [params, setParams] = useSearchParams();
    const tab = (params.get('tab') as Tab | null) ?? 'expenses';
    const navigate = useNavigate();
    const { data: group, isLoading, error } = useGroup(groupId);
    const [inviting, setInviting] = useState(false);
    const [settings, setSettings] = useState(false);

    // The chat lives in the URL (?chat=1, or ?chat=<expenseId>) so the phone's back button closes it.
    const chatParam = params.get('chat');
    const pushedChat = useRef(false);
    const openChat = useCallback(
        (expenseId?: string) => {
            pushedChat.current = true;
            setParams((p) => {
                const next = new URLSearchParams(p);
                next.set('chat', expenseId ?? '1');
                return next;
            });
        },
        [setParams]
    );
    const closeChat = () => {
        if (pushedChat.current) {
            pushedChat.current = false;
            navigate(-1);
            return;
        }
        setParams(
            (p) => {
                const next = new URLSearchParams(p);
                next.delete('chat');
                return next;
            },
            { replace: true }
        );
    };
    const chatUnread = useSummary().data?.groups.find((g) => g.id === groupId)?.chatUnread ?? 0;

    // Fresh group: open the invite sheet once.
    useEffect(() => {
        if (params.get('welcome') && group) {
            setInviting(true);
            params.delete('welcome');
            setParams(params, { replace: true });
        }
    }, [params, setParams, group]);

    const ctx = useMemo<GroupContext | null>(() => {
        if (!group) return null;
        const byId = new Map(group.members.map((m) => [m.id, m]));
        return {
            group,
            me: byId.get(group.me.memberId)!,
            memberName: (id) => (id === group.me.memberId ? 'You' : (byId.get(id)?.name ?? 'Former member')),
            canManage: group.me.role !== 'MEMBER',
            openChat
        };
    }, [group, openChat]);

    if (error) {
        const gone = error instanceof ApiError && error.status === 404;
        return (
            <Empty title={gone ? 'Group not found' : "Couldn't load this group"} action={<Button onClick={() => navigate('/')}>Back home</Button>}>
                {gone ? "It may have been deleted, or you're no longer a member." : (error as Error).message}
            </Empty>
        );
    }

    if (isLoading || !ctx) {
        return (
            <div className="space-y-4">
                <Skeleton className="h-8 w-48" />
                <Skeleton className="h-28 w-full rounded-2xl" />
                <Skeleton className="h-64 w-full rounded-2xl" />
            </div>
        );
    }

    const { me } = ctx;
    const active = group!.members.filter((m) => !m.leftAt);
    const setTab = (t: Tab) => setParams(t === 'expenses' ? {} : { tab: t }, { replace: true });

    return (
        <div className="animate-in">
            <header className="pt-safe relative -mx-4 -mt-4 mb-5 overflow-hidden bg-linear-135 from-brand to-brand-deep px-4 pt-3 pb-5 text-brand-fg md:mx-0 md:mt-0 md:rounded-3xl md:px-6 md:pt-5 md:pb-6">
                <div aria-hidden className="pointer-events-none absolute -top-16 -right-10 h-56 w-56 rounded-full bg-white/10 blur-2xl will-change-transform [animation:drift_18s_ease-in-out_infinite_alternate]" />
                <div className="relative flex items-center justify-between">
                    <Link to="/groups" className="-ml-2 inline-flex items-center gap-1 rounded-lg p-2 text-sm font-semibold hover:bg-white/10" aria-label="All groups">
                        <ArrowLeft className="h-5 w-5" /> <span className="hidden md:inline">All groups</span>
                    </Link>
                    <div className="ml-auto flex gap-1">
                        <Link to={`/analysis?group=${groupId}`} className="rounded-lg p-2 hover:bg-white/10" aria-label="Analysis" title="Analysis">
                            <BarChart3 className="h-5 w-5" />
                        </Link>
                        <button onClick={() => setInviting(true)} className="rounded-lg p-2 hover:bg-white/10" aria-label="Invite people" title="Invite people">
                            <UserPlus className="h-5 w-5" />
                        </button>
                        <button onClick={() => setSettings(true)} className="rounded-lg p-2 hover:bg-white/10" aria-label="Group settings" title="Group settings">
                            <Settings2 className="h-5 w-5" />
                        </button>
                    </div>
                </div>
                <div className="relative mt-2 flex items-center gap-3">
                    <span className="pop-in rounded-xl ring-2 ring-white/30">
                        <GroupBadge group={group!} />
                    </span>
                    <div className="min-w-0">
                        <h1 className="truncate font-display text-2xl font-bold tracking-tight md:text-[28px]">{group!.name}</h1>
                        {group!.description && <p className="truncate text-sm opacity-80">{group!.description}</p>}
                    </div>
                </div>
                <div className="relative mt-3 flex items-center gap-2">
                    <div className="flex -space-x-2">
                        {active.slice(0, 5).map((m) => (
                            <span key={m.id} className="rounded-full ring-2 ring-brand">
                                <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                            </span>
                        ))}
                    </div>
                    <span className="text-sm opacity-85">
                        {active.length} {active.length === 1 ? 'member' : 'members'}
                    </span>
                    {group!.archived && <Badge>Archived</Badge>}
                </div>
                <div className="relative mt-4 flex flex-wrap items-end justify-between gap-3 rounded-2xl bg-black/20 px-4 py-3 dark:bg-black/30">
                    <div>
                        <p className="text-sm opacity-85">Your balance</p>
                        <p className="font-display text-2xl font-bold tabular">
                            {me.balance === 0 ? "You're all settled" : me.balance > 0 ? `You get back ${money(me.balance, group!.currency)}` : `You owe ${money(me.balance, group!.currency)}`}
                        </p>
                    </div>
                    {me.balance !== 0 && tab !== 'balances' && (
                        <button onClick={() => setTab('balances')} className="h-9 rounded-full bg-brand-fg px-4 text-sm font-bold text-brand transition hover:brightness-110">
                            {me.balance < 0 ? 'Settle up' : 'See who owes'}
                        </button>
                    )}
                </div>
            </header>

            <div className="sticky top-0 z-10 -mx-4 mb-4 bg-bg/90 px-4 py-2 backdrop-blur md:mx-0 md:bg-bg md:px-0 md:backdrop-blur-none">
                <div className="flex gap-2">
                    <div role="tablist" aria-label="Group sections" className="flex flex-1 gap-1 rounded-2xl border border-border bg-surface p-1">
                        {(['expenses', 'balances', 'members'] as const).map((t) => (
                            <button
                                key={t}
                                role="tab"
                                aria-selected={tab === t}
                                onClick={() => setTab(t)}
                                className={clsx('flex-1 rounded-xl px-3 py-2 text-sm font-semibold capitalize transition', tab === t ? 'bg-brand text-brand-fg shadow-sm' : 'text-muted hover:bg-surface-2 hover:text-fg')}
                            >
                                {t}
                            </button>
                        ))}
                    </div>
                    <button
                        onClick={() => openChat()}
                        className="relative inline-flex shrink-0 items-center gap-2 rounded-2xl border border-border bg-surface px-3.5 text-sm font-semibold transition hover:border-brand/50 hover:bg-surface-2"
                        aria-label={chatUnread ? `Group chat, ${chatUnread} unread` : 'Group chat'}
                        title="Group chat"
                    >
                        <MessageCircle className="h-5 w-5 text-brand" />
                        <span className="hidden sm:inline">Chat</span>
                        {chatUnread > 0 && (
                            <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 text-[11px] font-bold text-brand-fg tabular ring-2 ring-bg">
                                {chatUnread > 99 ? '99+' : chatUnread}
                            </span>
                        )}
                    </button>
                </div>
            </div>

            {tab === 'expenses' && <ExpensesTab ctx={ctx} />}
            {tab === 'balances' && <BalancesTab ctx={ctx} />}
            {tab === 'members' && <MembersTab ctx={ctx} onInvite={() => setInviting(true)} />}

            {!group!.archived && tab === 'expenses' && (
                <Link
                    to={`/groups/${groupId}/expenses/new`}
                    className="fixed right-10 bottom-10 z-20 hidden h-14 items-center gap-2 rounded-2xl bg-brand px-5 font-semibold text-brand-fg shadow-pop transition hover:-translate-y-0.5 hover:brightness-110 md:inline-flex"
                >
                    <Plus className="h-5 w-5" /> Add expense
                </Link>
            )}

            <InviteDialog open={inviting} onOpenChange={setInviting} group={group!} />
            <GroupSettingsDialog open={settings} onOpenChange={setSettings} ctx={ctx} />
            {chatParam !== null && <ChatPanel ctx={ctx} onClose={closeChat} initialExpenseId={chatParam !== '1' ? chatParam : undefined} />}
        </div>
    );
}

