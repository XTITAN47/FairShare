import { clsx } from 'clsx';
import { Plus, Search, Users, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router';
import type { ShellContext } from '../components/AppShell';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/field';
import { Card, Empty, Skeleton } from '../components/ui/misc';
import { GroupCard } from '../features/GroupCard';
import { money } from '../lib/format';
import { useSummary } from '../lib/queries';
import type { GroupSummary } from '../lib/types';

type Filter = 'all' | 'owe' | 'owed' | 'settled' | 'archived';
type Sort = 'recent' | 'balance' | 'name';

const filters: { key: Filter; label: string; test: (g: GroupSummary) => boolean }[] = [
    { key: 'all', label: 'All', test: (g) => !g.archived },
    { key: 'owe', label: 'You owe', test: (g) => !g.archived && g.myBalance < 0 },
    { key: 'owed', label: 'Owed to you', test: (g) => !g.archived && g.myBalance > 0 },
    { key: 'settled', label: 'Settled', test: (g) => !g.archived && g.myBalance === 0 },
    { key: 'archived', label: 'Archived', test: (g) => g.archived }
];

const sorters: Record<Sort, (a: GroupSummary, b: GroupSummary) => number> = {
    recent: (a, b) => (b.lastActivityAt ?? b.updatedAt).localeCompare(a.lastActivityAt ?? a.updatedAt),
    balance: (a, b) => Math.abs(b.myBalance) - Math.abs(a.myBalance),
    name: (a, b) => a.name.localeCompare(b.name)
};

export default function GroupsPage() {
    const { openCreateGroup } = useOutletContext<ShellContext>();
    const { data, isLoading, error, refetch } = useSummary();
    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [sort, setSort] = useState<Sort>('recent');

    const groups = useMemo(() => data?.groups ?? [], [data]);
    const activeCount = groups.filter((g) => !g.archived).length;
    const shown = useMemo(() => {
        const test = filters.find((f) => f.key === filter)!.test;
        const needle = query.trim().toLowerCase();
        const matches = (g: GroupSummary) =>
            !needle ||
            g.name.toLowerCase().includes(needle) ||
            !!g.description?.toLowerCase().includes(needle) ||
            (g.membersPreview ?? []).some((m) => m.name.toLowerCase().includes(needle));
        return groups.filter((g) => test(g) && matches(g)).sort(sorters[sort]);
    }, [groups, filter, query, sort]);

    if (error) {
        return (
            <Empty title="Couldn't load your groups" action={<Button onClick={() => refetch()}>Try again</Button>}>
                {(error as Error).message}
            </Empty>
        );
    }

    const searching = query.trim() !== '' || filter !== 'all';

    return (
        <div className="space-y-5">
            <header className="rise flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="font-display text-2xl font-bold md:text-[28px]">Groups</h1>
                    <p className="mt-1 text-sm text-muted">Everything you share, in one place.</p>
                </div>
                <Button onClick={openCreateGroup} className="hidden sm:inline-flex">
                    <Plus className="h-4 w-4" /> New group
                </Button>
            </header>

            {isLoading ? (
                <Skeleton className="h-20 rounded-2xl" />
            ) : (
                <div className="stagger grid grid-cols-3 gap-3">
                    <Tile label={activeCount === 1 ? 'Active group' : 'Active groups'} value={String(activeCount)} />
                    <Tile label="You owe" value={money(data?.totals.owe ?? 0)} tone={(data?.totals.owe ?? 0) > 0 ? 'owe' : undefined} />
                    <Tile label="You get back" value={money(data?.totals.owed ?? 0)} tone={(data?.totals.owed ?? 0) > 0 ? 'owed' : undefined} />
                </div>
            )}

            {groups.length > 0 && (
                <div className="flex flex-col gap-3 md:flex-row md:items-center">
                    <label className="relative flex-1">
                        <span className="sr-only">Search groups</span>
                        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
                        <input
                            type="search"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                            placeholder="Search by group, description or member"
                            className="h-10 w-full rounded-xl border border-border bg-surface pr-9 pl-9 text-sm outline-none placeholder:text-subtle focus:border-brand"
                        />
                        {query && (
                            <button type="button" onClick={() => setQuery('')} aria-label="Clear search" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-md p-1 text-subtle hover:text-fg">
                                <X className="h-4 w-4" />
                            </button>
                        )}
                    </label>
                    <label className="flex shrink-0 items-center gap-2 text-sm text-muted">
                        Sort
                        <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-10 w-auto">
                            <option value="recent">Recently active</option>
                            <option value="balance">Biggest balance</option>
                            <option value="name">Name</option>
                        </Select>
                    </label>
                </div>
            )}

            {groups.length > 0 && (
                <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0" role="radiogroup" aria-label="Show">
                    {filters.map((f) => {
                        const count = groups.filter(f.test).length;
                        if (f.key === 'archived' && count === 0) return null;
                        return (
                            <button
                                key={f.key}
                                role="radio"
                                aria-checked={filter === f.key}
                                onClick={() => setFilter(f.key)}
                                className={clsx(
                                    'flex shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm font-semibold transition',
                                    filter === f.key ? 'border-brand bg-brand-soft text-brand-ink' : 'border-border bg-surface text-muted hover:border-brand hover:text-fg'
                                )}
                            >
                                {f.label}
                                <span className="text-xs font-medium opacity-70 tabular">{count}</span>
                            </button>
                        );
                    })}
                </div>
            )}

            {isLoading ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {[0, 1, 2].map((i) => (
                        <Skeleton key={i} className="h-44 rounded-[22px]" />
                    ))}
                </div>
            ) : groups.length === 0 ? (
                <Card>
                    <Empty icon={<Users className="h-6 w-6" />} title="No groups yet" action={<Button onClick={openCreateGroup}>Create your first group</Button>}>
                        Make a group for a trip or your flat, then invite people by email, phone or a link.
                    </Empty>
                </Card>
            ) : shown.length === 0 ? (
                <Card>
                    <Empty
                        icon={<Search className="h-6 w-6" />}
                        title="No groups match"
                        action={
                            <Button
                                variant="outline"
                                onClick={() => {
                                    setQuery('');
                                    setFilter('all');
                                }}
                            >
                                Show all groups
                            </Button>
                        }
                    >
                        Try another search or filter.
                    </Empty>
                </Card>
            ) : (
                <div className="stagger grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {shown.map((g) => (
                        <GroupCard key={g.id} group={g} />
                    ))}
                    {!searching && (
                        <button
                            onClick={openCreateGroup}
                            className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-[22px] border-2 border-dashed border-border text-[15px] font-bold text-brand transition hover:border-brand hover:bg-brand-soft/40"
                        >
                            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brand-soft">
                                <Plus className="h-5 w-5" />
                            </span>
                            New group
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

function Tile({ label, value, tone }: { label: string; value: string; tone?: 'owed' | 'owe' }) {
    return (
        <div className="min-w-0 rounded-2xl border border-border bg-surface px-3 py-3 sm:px-4 sm:py-3.5">
            <p className="truncate text-xs text-muted">{label}</p>
            <p className={clsx('mt-1 truncate font-display text-lg font-bold tabular sm:text-xl', tone === 'owed' && 'text-owed', tone === 'owe' && 'text-owe')}>{value}</p>
        </div>
    );
}
