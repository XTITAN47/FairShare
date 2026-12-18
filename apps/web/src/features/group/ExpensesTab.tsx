import { Receipt, Search } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/field';
import { Card, Empty, ListSkeleton } from '../../components/ui/misc';
import { money, monthLabel, shortDate } from '../../lib/format';
import { useExpenses } from '../../lib/queries';
import type { Expense } from '../../lib/types';
import type { GroupContext } from '../../pages/GroupPage';
import { CategoryIcon } from '../categories';
import { ExpenseDetailDialog } from './ExpenseDetailDialog';

/** What this expense means for the viewer: lent (paid more than their share) or borrowed. */
export function myNet(e: Expense, memberId: string) {
    const paid = e.payers.find((p) => p.memberId === memberId)?.amount ?? 0;
    const share = e.shares.find((s) => s.memberId === memberId)?.amount ?? 0;
    return paid - share;
}

export function ExpensesTab({ ctx }: { ctx: GroupContext }) {
    const [search, setSearch] = useState('');
    const q = useDeferredValue(search.trim());
    const list = useExpenses(ctx.group.id, q);
    const [openId, setOpenId] = useState<string | null>(null);
    const items = list.data?.pages.flatMap((p) => p.items) ?? [];

    // Month headers like a bank statement.
    const sections: { month: string; items: Expense[] }[] = [];
    for (const e of items) {
        const m = monthLabel(e.date);
        if (sections.at(-1)?.month !== m) sections.push({ month: m, items: [] });
        sections.at(-1)!.items.push(e);
    }

    return (
        <div>
            <div className="relative mb-4">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-subtle" />
                <Input className="pl-10" placeholder="Search expenses" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search expenses" />
            </div>

            {list.isLoading ? (
                <Card className="p-4">
                    <ListSkeleton rows={5} />
                </Card>
            ) : items.length === 0 ? (
                <Card>
                    <Empty icon={<Receipt className="h-6 w-6" />} title={q ? 'Nothing matches' : 'No expenses yet'}>
                        {q ? 'Try a different word.' : 'Add the first one: who paid, how much, and who it was for.'}
                    </Empty>
                </Card>
            ) : (
                <div className="stagger space-y-5">
                    {sections.map((s) => (
                        <section key={s.month}>
                            <h3 className="mb-2 flex items-baseline justify-between px-1 text-xs font-semibold tracking-wide text-muted uppercase">
                                {s.month}
                                <span className="tabular normal-case">{money(s.items.reduce((t, e) => t + e.amount, 0), ctx.group.currency)}</span>
                            </h3>
                            <Card className="divide-y divide-border overflow-hidden">
                                {s.items.map((e) => (
                                    <ExpenseRow key={e.id} expense={e} ctx={ctx} onOpen={() => setOpenId(e.id)} />
                                ))}
                            </Card>
                        </section>
                    ))}
                    {list.hasNextPage && (
                        <Button variant="ghost" block onClick={() => list.fetchNextPage()} loading={list.isFetchingNextPage}>
                            Load older expenses
                        </Button>
                    )}
                </div>
            )}

            {openId && (
                <ExpenseDetailDialog
                    expenseId={openId}
                    ctx={ctx}
                    onClose={() => setOpenId(null)}
                    onDiscuss={() => {
                        setOpenId(null);
                        ctx.openChat(openId);
                    }}
                />
            )}
        </div>
    );
}

function ExpenseRow({ expense: e, ctx, onOpen }: { expense: Expense; ctx: GroupContext; onOpen: () => void }) {
    const net = myNet(e, ctx.me.id);
    const payer = e.payers.length > 1 ? `${e.payers.length} people` : ctx.memberName(e.payers[0]?.memberId ?? '');
    const involved = e.shares.some((s) => s.memberId === ctx.me.id) || e.payers.some((p) => p.memberId === ctx.me.id);

    return (
        <button onClick={onOpen} className="group flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-surface-2">
            <div className="w-9 shrink-0 text-center text-[11px] leading-tight text-subtle uppercase">{shortDate(e.date).replace(' ', '\n')}</div>
            <CategoryIcon category={e.category} />
            <div className="min-w-0 flex-1">
                <p className="truncate font-medium transition group-hover:text-brand">{e.description}</p>
                <p className="truncate text-xs text-muted">
                    {payer} paid {money(e.amount, e.currency)}
                </p>
            </div>
            <div className="text-right text-xs">
                {!involved ? (
                    <span className="text-subtle">not involved</span>
                ) : net === 0 ? (
                    <span className="text-subtle">no balance</span>
                ) : (
                    <>
                        <p className={net > 0 ? 'text-owed' : 'text-owe'}>{net > 0 ? 'you lent' : 'you borrowed'}</p>
                        <p className={`text-sm font-semibold tabular ${net > 0 ? 'text-owed' : 'text-owe'}`}>{money(net, e.currency)}</p>
                    </>
                )}
            </div>
        </button>
    );
}
