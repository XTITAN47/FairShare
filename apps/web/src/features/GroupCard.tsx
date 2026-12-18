import { clsx } from 'clsx';
import { MessageCircle } from 'lucide-react';
import { Link } from 'react-router';
import { Avatar, Badge } from '../components/ui/misc';
import { colorFor } from '../lib/colors';
import { money, timeAgo } from '../lib/format';
import type { GroupSummary } from '../lib/types';

export function GroupBadge({ group, size = 'md' }: { group: { id: string; name: string }; size?: 'sm' | 'md' }) {
    return (
        <span
            className={clsx('flex shrink-0 items-center justify-center rounded-xl font-display font-bold text-[#0b0d12]', size === 'sm' ? 'h-9 w-9 text-sm' : 'h-11 w-11')}
            style={{ background: colorFor(group.id) }}
            aria-hidden
        >
            {group.name.trim()[0]?.toUpperCase()}
        </span>
    );
}

/** What you get back or owe in a group, in words and colour. */
export function balanceText(g: Pick<GroupSummary, 'myBalance' | 'currency'>) {
    if (g.myBalance === 0) return 'All settled';
    return g.myBalance > 0 ? `You get ${money(g.myBalance, g.currency)}` : `You owe ${money(g.myBalance, g.currency)}`;
}

/** A group at a glance: who is in it, how lively it is, what it cost and where you stand. */
export function GroupCard({ group: g }: { group: GroupSummary }) {
    // Older cached data (from before the API sent these) may not have them yet.
    const faces = g.membersPreview ?? [];
    const extra = g.memberCount - faces.length;
    const last = g.lastActivityAt ?? g.updatedAt;

    return (
        <Link
            to={`/groups/${g.id}`}
            className={clsx('lift flex flex-col gap-3.5 rounded-[22px] border border-border bg-surface p-4 md:p-[18px]', g.archived && 'opacity-75')}
            aria-label={`${g.name}. ${g.memberCount} members. ${balanceText(g)}.${g.chatUnread ? ` ${g.chatUnread} unread chat messages.` : ''}`}
        >
            <div className="flex items-center gap-3">
                <GroupBadge group={g} />
                <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-2">
                        <span className="truncate font-semibold">{g.name}</span>
                        {g.myRole !== 'MEMBER' && <Badge tone="brand">{g.myRole === 'OWNER' ? 'Owner' : 'Admin'}</Badge>}
                        {g.archived && <Badge>Archived</Badge>}
                    </p>
                    <p className="truncate text-xs text-muted">
                        {g.expenseCount} {g.expenseCount === 1 ? 'expense' : 'expenses'} · active {timeAgo(last)}
                    </p>
                </div>
            </div>

            <div className="flex items-center gap-2.5">
                <div className="flex -space-x-2" aria-hidden>
                    {faces.map((m) => (
                        <span key={m.id} className="rounded-full ring-2 ring-surface">
                            <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                        </span>
                    ))}
                    {extra > 0 && (
                        <span className="flex h-7 min-w-7 items-center justify-center rounded-full bg-surface-2 px-1.5 text-[11px] font-semibold text-muted ring-2 ring-surface">+{extra}</span>
                    )}
                </div>
                <span className="text-xs text-muted">
                    {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                </span>
                {!!g.chatUnread && (
                    <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-ink" aria-hidden>
                        <MessageCircle className="h-3.5 w-3.5" /> {g.chatUnread > 99 ? '99+' : g.chatUnread} new
                    </span>
                )}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border pt-3 text-sm">
                <span className="text-muted">
                    Spent <span className="font-medium text-fg tabular">{money(g.totalSpent, g.currency)}</span>
                </span>
                <span
                    className={clsx(
                        'rounded-full bg-surface-2 px-2.5 py-1 text-xs font-semibold tabular',
                        g.myBalance > 0 ? 'text-owed' : g.myBalance < 0 ? 'text-owe' : 'text-muted'
                    )}
                >
                    {balanceText(g)}
                </span>
            </div>
        </Link>
    );
}
