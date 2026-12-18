import { clsx } from 'clsx';
import { ArrowRight, Plus, Users } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useOutletContext } from 'react-router';
import type { ShellContext } from '../components/AppShell';
import { Button } from '../components/ui/button';
import { Amount, Card, Empty, ListSkeleton, SectionTitle, Skeleton } from '../components/ui/misc';
import { ActivityItem } from '../features/ActivityItem';
import { GroupBadge, GroupCard } from '../features/GroupCard';
import { InviteCard } from '../features/InviteCard';
import { useMe } from '../lib/auth';
import { money } from '../lib/format';
import { useSummary } from '../lib/queries';

/**
 * Counts the headline balance up from zero when Home opens, then glides from the
 * old figure to the new one whenever it changes (an expense or payment lands).
 */
function useCountUp(target: number, ms = 1000) {
    const [value, setValue] = useState(0);
    const current = useRef(0);
    useEffect(() => {
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
            current.current = target;
            setValue(target);
            return;
        }
        let raf = 0;
        const from = current.current;
        const start = performance.now();
        const step = (t: number) => {
            const k = Math.min(1, (t - start) / ms);
            // Whole rupees while moving so no paise flicker past; exact at the end.
            current.current = k < 1 ? Math.round((from + (target - from) * (1 - (1 - k) ** 3)) / 100) * 100 : target;
            setValue(current.current);
            if (k < 1) raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
        return () => cancelAnimationFrame(raf);
    }, [target, ms]);
    return value;
}

/** Only this tiny component re-renders on each animation frame, not the whole Home page. */
function CountUp({ value }: { value: number }) {
    return <>{money(useCountUp(value))}</>;
}

function greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function HomePage() {
    const me = useMe();
    const { openCreateGroup } = useOutletContext<ShellContext>();
    const { data, isLoading, error, refetch } = useSummary();

    const owed = data?.totals.owed ?? 0;
    const owe = data?.totals.owe ?? 0;
    const net = owed - owe;

    if (error) {
        return (
            <Empty title="Couldn't load your groups" action={<Button onClick={() => refetch()}>Try again</Button>}>
                {(error as Error).message}
            </Empty>
        );
    }

    const active = data?.groups.filter((g) => !g.archived) ?? [];
    // Home shows the liveliest few; the Groups page has them all.
    const recent = [...active].sort((a, b) => (b.lastActivityAt ?? b.updatedAt).localeCompare(a.lastActivityAt ?? a.updatedAt)).slice(0, 4);
    const pending = active.filter((g) => g.myBalance !== 0).sort((a, b) => Math.abs(b.myBalance) - Math.abs(a.myBalance));

    return (
        <div className="space-y-6">
            <header className="rise">
                <h1 className="font-display text-2xl font-bold md:text-[28px]">
                    {greeting()}, {me.name.split(' ')[0]}
                </h1>
                <p className="mt-1 text-sm text-muted">
                    {active.length} {active.length === 1 ? 'group' : 'groups'}
                    {pending.length > 0 && ` · ${pending.length} to settle`}
                </p>
            </header>

            <div className="stagger grid gap-4 lg:grid-cols-12">
                {/* Headline balance */}
                {isLoading ? (
                    <Skeleton className="h-52 rounded-3xl lg:col-span-7" />
                ) : (
                    <section className="flex flex-col gap-4 rounded-3xl bg-linear-135 from-brand to-brand-deep p-6 text-brand-fg lg:col-span-7">
                        <div>
                            <p className="text-sm opacity-85">{net > 0 ? 'Overall, you get back' : net < 0 ? 'Overall, you owe' : 'Overall'}</p>
                            <p className="font-display text-4xl font-extrabold tracking-tight tabular md:text-5xl">{net === 0 ? 'All settled' : <CountUp value={Math.abs(net)} />}</p>
                        </div>
                        <div>
                            <div className="grow-x flex h-2.5 overflow-hidden rounded-full bg-white/20" style={{ animationDelay: '0.2s' }}>
                                <span className="bg-owed" style={{ flex: owed || 0.0001 }} />
                                <span className="bg-owe" style={{ flex: owe || 0.0001 }} />
                            </div>
                            <div className="mt-2 flex justify-between gap-3 text-sm font-semibold">
                                <span>Owed to you {money(owed)}</span>
                                <span>You owe {money(owe)}</span>
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Link to="/analysis" className="inline-flex h-10 items-center gap-2 rounded-full bg-brand-fg px-4 text-sm font-bold text-brand transition hover:brightness-110">
                                Expense analysis <ArrowRight className="h-4 w-4" />
                            </Link>
                            <button onClick={openCreateGroup} className="inline-flex h-10 items-center gap-2 rounded-full border border-current px-4 text-sm font-bold transition hover:bg-white/10">
                                <Plus className="h-4 w-4" /> New group
                            </button>
                        </div>
                    </section>
                )}

                {/* Where money is waiting */}
                <Card className="p-5 lg:col-span-5">
                    <div className="mb-1 flex items-baseline justify-between">
                        <h2 className="font-semibold">Settle up</h2>
                        {pending.length > 0 && <span className="text-xs text-muted">{pending.length} waiting</span>}
                    </div>
                    {isLoading ? (
                        <ListSkeleton rows={3} />
                    ) : pending.length === 0 ? (
                        <p className="py-6 text-sm text-muted">You're all square. Nice.</p>
                    ) : (
                        <ul>
                            {pending.slice(0, 5).map((g) => (
                                <li key={g.id} className="flex items-center gap-3 border-t border-border py-3 first:border-t-0">
                                    <GroupBadge group={g} size="sm" />
                                    <div className="min-w-0 flex-1 text-sm">
                                        <p className="truncate font-semibold">{g.name}</p>
                                        <p className="text-muted">
                                            {g.myBalance > 0 ? 'you get ' : 'you owe '}
                                            <Amount value={g.myBalance} currency={g.currency} />
                                        </p>
                                    </div>
                                    <Link
                                        to={`/groups/${g.id}?tab=balances`}
                                        className={clsx(
                                            'inline-flex h-9 items-center rounded-lg px-3 text-sm font-semibold transition',
                                            g.myBalance < 0 ? 'bg-brand text-brand-fg hover:brightness-110' : 'border border-border hover:bg-surface-2'
                                        )}
                                    >
                                        {g.myBalance < 0 ? 'Pay' : 'View'}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                {/* Quick numbers */}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:col-span-12">
                    <Stat label="Owed to you" value={money(owed)} tone="owed" />
                    <Stat label="You owe" value={money(owe)} tone="owe" />
                    <Stat label="Active groups" value={String(active.length)} />
                    <Stat label="Waiting to settle" value={String(pending.length)} />
                </div>
            </div>

            {!!data?.invites.length && (
                <section className="rise">
                    <SectionTitle>Invites</SectionTitle>
                    <div className="space-y-3">
                        {data.invites.map((i) => (
                            <InviteCard key={i.id} invite={i} />
                        ))}
                    </div>
                </section>
            )}

            <div className="grid gap-6 lg:grid-cols-12">
                <section className="lg:col-span-7">
                    <SectionTitle
                        action={
                            <span className="flex items-center gap-1">
                                <Button size="sm" variant="ghost" onClick={openCreateGroup} className="text-brand">
                                    <Plus className="h-4 w-4" /> New group
                                </Button>
                                {active.length > 0 && (
                                    <Link to="/groups" className="rounded-lg px-2 py-1 text-sm font-semibold text-brand hover:bg-surface-2">
                                        See all{active.length > recent.length ? ` (${active.length})` : ''}
                                    </Link>
                                )}
                            </span>
                        }
                    >
                        Groups
                    </SectionTitle>
                    {isLoading ? (
                        <Card className="p-4">
                            <ListSkeleton />
                        </Card>
                    ) : active.length === 0 ? (
                        <Card>
                            <Empty icon={<Users className="h-6 w-6" />} title="No groups yet" action={<Button onClick={openCreateGroup}>Create your first group</Button>}>
                                Make a group for a trip or your flat, then invite people by email, phone or a link.
                            </Empty>
                        </Card>
                    ) : (
                        <div className="stagger grid gap-3 sm:grid-cols-2">
                            {recent.map((g) => (
                                <GroupCard key={g.id} group={g} />
                            ))}
                        </div>
                    )}
                </section>

                {!!data?.recentActivity.length && (
                    <section className="lg:col-span-5">
                        <SectionTitle
                            action={
                                <Link to="/activity" className="text-sm font-semibold text-brand">
                                    See all
                                </Link>
                            }
                        >
                            Recent activity
                        </SectionTitle>
                        <Card className="px-4">
                            <ul className="divide-y divide-border">
                                {data.recentActivity.slice(0, 6).map((a) => (
                                    <ActivityItem key={a.id} activity={a} showGroup />
                                ))}
                            </ul>
                        </Card>
                    </section>
                )}
            </div>
        </div>
    );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: 'owed' | 'owe' }) {
    return (
        <div className="lift rounded-2xl border border-border bg-surface px-4 py-3.5">
            <p className="text-xs text-muted">{label}</p>
            <p className={clsx('mt-1 font-display text-xl font-bold tabular', tone === 'owed' && 'text-owed', tone === 'owe' && 'text-owe')}>{value}</p>
        </div>
    );
}
