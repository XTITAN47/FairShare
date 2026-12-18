import { useMutation, useQueryClient } from '@tanstack/react-query';
import { MessageCircle, Pencil, Send, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Dialog } from '../../components/ui/dialog';
import { Input } from '../../components/ui/field';
import { Avatar, ListSkeleton } from '../../components/ui/misc';
import { errorMessage } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { money, shortDate, timeAgo } from '../../lib/format';
import { expenseApi, keys, useComments, useExpense, useInvalidateGroup } from '../../lib/queries';
import type { GroupContext } from '../../pages/GroupPage';
import { CATEGORIES, CategoryIcon } from '../categories';

const SPLIT_LABEL = { EQUAL: 'split equally', EXACT: 'split by exact amounts', PERCENT: 'split by percentage', SHARES: 'split by shares' };

/** `onDiscuss` adds a button that takes this expense into the group chat. */
export function ExpenseDetailDialog({
    expenseId,
    ctx,
    onClose,
    onDiscuss
}: {
    expenseId: string;
    ctx: GroupContext;
    onClose: () => void;
    onDiscuss?: () => void;
}) {
    const { group, memberName, canManage } = ctx;
    const me = useMe();
    const { data: e, isLoading } = useExpense(group.id, expenseId);
    const navigate = useNavigate();
    const invalidate = useInvalidateGroup();

    const remove = useMutation({
        mutationFn: () => expenseApi.remove(group.id, expenseId),
        onSuccess: async () => {
            await invalidate(group.id);
            onClose();
            toast('Expense deleted', {
                action: {
                    label: 'Undo',
                    onClick: () => void expenseApi.restore(group.id, expenseId).then(() => invalidate(group.id))
                }
            });
        },
        onError: (err) => toast.error(errorMessage(err))
    });

    const canEdit = !!e && !group.archived && (e.createdByUserId === me.id || canManage);

    return (
        <Dialog
            open
            onOpenChange={(o) => !o && onClose()}
            title={e?.description ?? 'Expense'}
            footer={
                canEdit ? (
                    <>
                        <Button variant="outline" onClick={() => navigate(`/groups/${group.id}/expenses/${expenseId}/edit`)}>
                            <Pencil className="h-4 w-4" /> Edit
                        </Button>
                        <Button variant="ghost" className="ml-auto text-owe" onClick={() => remove.mutate()} loading={remove.isPending}>
                            <Trash2 className="h-4 w-4" /> Delete
                        </Button>
                    </>
                ) : undefined
            }
        >
            {isLoading || !e ? (
                <ListSkeleton rows={3} />
            ) : (
                <div className="space-y-5">
                    <div className="flex items-center gap-3">
                        <CategoryIcon category={e.category} className="h-12 w-12" />
                        <div>
                            <p className="text-2xl font-semibold tabular">{money(e.amount, e.currency)}</p>
                            <p className="text-sm text-muted">
                                {CATEGORIES[e.category]?.label ?? 'Other'} · {shortDate(e.date)} · {SPLIT_LABEL[e.splitType]}
                            </p>
                        </div>
                    </div>

                    <div>
                        <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Paid by</h3>
                        <ul className="space-y-2">
                            {e.payers.map((p) => (
                                <li key={p.memberId} className="flex items-center gap-3 text-sm">
                                    <Avatar name={memberName(p.memberId)} size="sm" />
                                    <span className="flex-1">{memberName(p.memberId)}</span>
                                    <span className="font-medium tabular">{money(p.amount, e.currency)}</span>
                                </li>
                            ))}
                        </ul>
                    </div>

                    <div>
                        <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Split</h3>
                        <ul className="space-y-2">
                            {e.shares.map((s) => (
                                <li key={s.memberId} className="flex items-center gap-3 text-sm">
                                    <Avatar name={memberName(s.memberId)} size="sm" />
                                    <span className="flex-1">
                                        {memberName(s.memberId)}
                                        {e.splitType === 'PERCENT' && s.splitValue != null && <span className="text-muted"> · {s.splitValue / 100}%</span>}
                                        {e.splitType === 'SHARES' && s.splitValue != null && <span className="text-muted"> · {s.splitValue} share{s.splitValue === 1 ? '' : 's'}</span>}
                                    </span>
                                    <span className="tabular">{money(s.amount, e.currency)}</span>
                                </li>
                            ))}
                        </ul>
                    </div>

                    {e.notes && <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm whitespace-pre-wrap">{e.notes}</p>}

                    {onDiscuss && !group.archived && (
                        <Button variant="secondary" block onClick={onDiscuss}>
                            <MessageCircle className="h-4 w-4" /> Discuss in group chat
                        </Button>
                    )}

                    <Comments groupId={group.id} expenseId={e.id} />

                    <p className="text-xs text-subtle">
                        Added {timeAgo(e.createdAt)}
                        {e.version > 1 && ` · edited ${timeAgo(e.updatedAt)}`}
                    </p>
                </div>
            )}
        </Dialog>
    );
}

function Comments({ groupId, expenseId }: { groupId: string; expenseId: string }) {
    const { data } = useComments(groupId, expenseId);
    const [body, setBody] = useState('');
    const qc = useQueryClient();
    const add = useMutation({
        mutationFn: () => expenseApi.comment(groupId, expenseId, body.trim()),
        onSuccess: () => {
            setBody('');
            void qc.invalidateQueries({ queryKey: keys.comments(groupId, expenseId) });
        },
        onError: (err) => toast.error(errorMessage(err))
    });

    function submit(e: FormEvent) {
        e.preventDefault();
        if (body.trim()) add.mutate();
    }

    return (
        <div>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">Comments</h3>
            {!!data?.length && (
                <ul className="mb-3 space-y-3">
                    {data.map((c) => (
                        <li key={c.id} className="flex gap-2.5 text-sm">
                            <Avatar name={c.author?.name ?? '?'} size="sm" />
                            <div className="rounded-2xl rounded-tl-sm bg-surface-2 px-3 py-2">
                                <p className="text-xs font-medium">
                                    {c.isMine ? 'You' : c.author?.name} <span className="font-normal text-subtle">· {timeAgo(c.createdAt)}</span>
                                </p>
                                <p className="whitespace-pre-wrap">{c.body}</p>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            <form onSubmit={submit} className="flex gap-2">
                <Input placeholder="Add a comment" value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} aria-label="Comment" />
                <Button type="submit" size="icon" variant="secondary" loading={add.isPending} disabled={!body.trim()} aria-label="Send comment">
                    {!add.isPending && <Send className="h-4 w-4" />}
                </Button>
            </form>
        </div>
    );
}
