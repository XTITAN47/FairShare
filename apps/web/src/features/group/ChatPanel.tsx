import * as D from '@radix-ui/react-dialog';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { ArrowDown, Lock, MessageCircle, Receipt, Search, Send, Trash2, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { Avatar, Skeleton } from '../../components/ui/misc';
import { errorMessage } from '../../lib/api';
import { useMe } from '../../lib/auth';
import { removeMessage, setOpenChat, setUnread, upsertMessage } from '../../lib/chat';
import { money, shortDate } from '../../lib/format';
import { chatApi, useChat, useExpenses } from '../../lib/queries';
import type { ChatMessage, Expense } from '../../lib/types';
import type { GroupContext } from '../../pages/GroupPage';
import { CategoryIcon } from '../categories';
import { ExpenseDetailDialog } from './ExpenseDetailDialog';

const MAX = 2000;
const RUN_GAP_MS = 5 * 60_000;

type Attached = { id: string; description: string; amount: number; currency: string };

const dayKey = (iso: string) => new Date(iso).toDateString();
const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function dayLabel(iso: string) {
    const d = new Date(iso);
    const today = new Date();
    const yesterday = new Date(today.getTime() - 86_400_000);
    if (d.toDateString() === today.toDateString()) return 'Today';
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
}

/**
 * Group chat: a right-hand drawer on wide screens, full screen on phones. Messages
 * can point at an expense, which opens its details in place.
 */
export function ChatPanel({ ctx, onClose, initialExpenseId }: { ctx: GroupContext; onClose: () => void; initialExpenseId?: string }) {
    const { group, canManage } = ctx;
    const me = useMe();
    const qc = useQueryClient();
    const { data, isLoading, error, hasNextPage, fetchNextPage, isFetchingNextPage } = useChat(group.id);
    const messages = useMemo(() => (data?.pages.flatMap((p) => p.items) ?? []).slice().reverse(), [data]);

    const [body, setBody] = useState('');
    const [attached, setAttached] = useState<Attached | null>(null);
    const [picking, setPicking] = useState(false);
    const [selected, setSelected] = useState<string | null>(null);
    const [viewing, setViewing] = useState<string | null>(null);
    const [newBelow, setNewBelow] = useState(false);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    // Opened from an expense: start with that expense attached.
    const expenses = useExpenses(group.id, '');
    const recent = useMemo(() => expenses.data?.pages.flatMap((p) => p.items) ?? [], [expenses.data]);
    const appliedInitial = useRef(false);
    useEffect(() => {
        if (appliedInitial.current || !initialExpenseId) return;
        const e = recent.find((x) => x.id === initialExpenseId);
        if (e) {
            appliedInitial.current = true;
            setAttached({ id: e.id, description: e.description, amount: e.amount, currency: e.currency });
            inputRef.current?.focus();
        }
    }, [initialExpenseId, recent]);

    // While this panel is open its messages are read: clear the badge and tell the server.
    useEffect(() => {
        setOpenChat(group.id);
        return () => setOpenChat(null);
    }, [group.id]);
    const newestFromOthers = useMemo(() => messages.findLast((m) => !m.pending && m.author?.id !== me.id)?.id, [messages, me.id]);
    useEffect(() => {
        setUnread(qc, group.id, () => 0);
        const t = setTimeout(() => void chatApi.read(group.id).catch(() => undefined), 500);
        return () => clearTimeout(t);
    }, [qc, group.id, newestFromOthers]);

    // ---------- scrolling ----------
    // State, not a ref: Radix mounts the portal a render late, and the effects below must run once it exists.
    const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
    const topRef = useRef<HTMLDivElement>(null);
    const view = useRef({ oldest: '', newest: '', scrollTop: 0, scrollHeight: 0, nearBottom: true });

    useLayoutEffect(() => {
        const el = scrollEl;
        if (!el) return;
        const oldest = messages[0]?.id ?? '';
        const newest = messages.at(-1)?.id ?? '';
        const prev = view.current;
        if (!prev.newest) {
            el.scrollTop = el.scrollHeight;
        } else if (oldest !== prev.oldest && newest === prev.newest) {
            // Older messages were added above: keep what the reader was looking at in place.
            el.scrollTop = prev.scrollTop + (el.scrollHeight - prev.scrollHeight);
        } else if (newest !== prev.newest) {
            const last = messages.at(-1);
            if (prev.nearBottom || last?.author?.id === me.id) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
            else setNewBelow(true);
        }
        view.current = { oldest, newest, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, nearBottom: prev.nearBottom };
    }, [messages, me.id, scrollEl]);

    const onScroll = () => {
        const el = scrollEl;
        if (!el) return;
        const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        view.current = { ...view.current, scrollTop: el.scrollTop, scrollHeight: el.scrollHeight, nearBottom };
        if (nearBottom) setNewBelow(false);
    };

    // Reaching the top loads the page before it.
    useEffect(() => {
        const root = scrollEl;
        const target = topRef.current;
        if (!root || !target || !hasNextPage) return;
        const io = new IntersectionObserver(([entry]) => {
            if (entry?.isIntersecting && !isFetchingNextPage) void fetchNextPage();
        }, { root, rootMargin: '200px 0px 0px 0px' });
        io.observe(target);
        return () => io.disconnect();
    }, [scrollEl, hasNextPage, isFetchingNextPage, fetchNextPage]);

    const scrollToBottom = () => {
        scrollEl?.scrollTo({ top: scrollEl.scrollHeight, behavior: 'smooth' });
        setNewBelow(false);
    };

    // ---------- writing ----------
    const send = useMutation({
        mutationFn: (v: { tempId: string; body: string; expense: Attached | null }) => chatApi.send(group.id, { body: v.body, expenseId: v.expense?.id }),
        onMutate: (v) =>
            upsertMessage(qc, {
                id: v.tempId,
                groupId: group.id,
                body: v.body,
                createdAt: new Date().toISOString(),
                author: { id: me.id, name: me.name, avatarUrl: me.avatarUrl },
                expense: v.expense ? { ...v.expense, deleted: false } : null,
                pending: true
            }),
        onSuccess: (m, v) => upsertMessage(qc, m, v.tempId),
        onError: (err, v) => {
            removeMessage(qc, group.id, v.tempId);
            setBody((b) => b || v.body);
            setAttached((a) => a ?? v.expense);
            toast.error(errorMessage(err));
        }
    });

    const remove = useMutation({
        mutationFn: (id: string) => chatApi.remove(group.id, id),
        onSuccess: (_r, id) => removeMessage(qc, group.id, id),
        onError: (err) => toast.error(errorMessage(err))
    });

    const submit = (e?: FormEvent) => {
        e?.preventDefault();
        const text = body.trim();
        if (!text) return;
        send.mutate({ tempId: `temp-${crypto.randomUUID()}`, body: text, expense: attached });
        setBody('');
        setAttached(null);
        setPicking(false);
        if (inputRef.current) inputRef.current.style.height = '';
        inputRef.current?.focus();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        // Enter sends on a keyboard; on phones the return key adds a line and the button sends.
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !matchMedia('(pointer: coarse)').matches) {
            e.preventDefault();
            submit();
        }
    };

    const grow = (el: HTMLTextAreaElement) => {
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
    };

    const active = group.members.filter((m) => !m.leftAt);

    return (
        <D.Root open onOpenChange={(o) => !o && onClose()}>
            <D.Portal>
                <D.Overlay className="fixed inset-0 z-40 bg-black/40 animate-in md:bg-black/25" />
                <D.Content
                    aria-describedby={undefined}
                    className={clsx(
                        'fixed inset-0 z-50 flex flex-col bg-surface pt-safe shadow-pop focus:outline-none',
                        'animate-up md:inset-y-4 md:right-4 md:left-auto md:w-[420px] md:overflow-hidden md:rounded-3xl md:border md:border-border md:pt-0 md:animate-[chat-in_240ms_cubic-bezier(0.2,0.8,0.2,1)]'
                    )}
                    onOpenAutoFocus={(e) => {
                        // Phones: don't pop the keyboard over the conversation straight away.
                        if (matchMedia('(pointer: coarse)').matches) e.preventDefault();
                    }}
                >
                    <header className="flex items-center gap-3 border-b border-border px-4 py-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink">
                            <MessageCircle className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <D.Title className="truncate font-semibold">Group chat</D.Title>
                            <p className="truncate text-xs text-muted">
                                {group.name} · {active.length} {active.length === 1 ? 'member' : 'members'}
                            </p>
                        </div>
                        <div className="hidden -space-x-2 sm:flex" aria-hidden>
                            {active.slice(0, 4).map((m) => (
                                <span key={m.id} className="rounded-full ring-2 ring-surface">
                                    <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                                </span>
                            ))}
                        </div>
                        <D.Close className="-mr-2 rounded-lg p-2 text-muted hover:bg-surface-2" aria-label="Close chat">
                            <X className="h-5 w-5" />
                        </D.Close>
                    </header>

                    <div className="relative min-h-0 flex-1">
                        <div
                            ref={setScrollEl}
                            onScroll={onScroll}
                            className="h-full overflow-y-auto overscroll-contain px-3 pt-2 pb-3"
                            role="log"
                            aria-live="polite"
                            aria-label="Messages"
                        >
                            {hasNextPage && (
                                <div ref={topRef} className="py-2 text-center text-xs text-subtle">
                                    {isFetchingNextPage ? 'Loading older messages…' : ' '}
                                </div>
                            )}
                            {isLoading ? (
                                <ChatSkeleton />
                            ) : error ? (
                                <p className="mt-10 text-center text-sm text-muted">Couldn't load the chat. {errorMessage(error)}</p>
                            ) : !messages.length ? (
                                <EmptyChat archived={group.archived} onPick={(t) => {
                                        setBody(t);
                                        inputRef.current?.focus();
                                    }} />
                            ) : (
                                messages.map((m, i) => {
                                    const prev = messages[i - 1];
                                    const next = messages[i + 1];
                                    const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
                                    const sameRun = (a?: ChatMessage, b?: ChatMessage) =>
                                        !!a && !!b && a.author?.id === b.author?.id && dayKey(a.createdAt) === dayKey(b.createdAt) && Math.abs(+new Date(b.createdAt) - +new Date(a.createdAt)) < RUN_GAP_MS;
                                    const mine = m.author?.id === me.id;
                                    return (
                                        <div key={m.id}>
                                            {newDay && (
                                                <div className="my-3 flex justify-center">
                                                    <span className="rounded-full bg-surface-2 px-3 py-1 text-[11px] font-semibold text-muted">{dayLabel(m.createdAt)}</span>
                                                </div>
                                            )}
                                            <Bubble
                                                m={m}
                                                mine={mine}
                                                first={!sameRun(prev, m)}
                                                last={!sameRun(m, next)}
                                                selected={selected === m.id}
                                                canDelete={!m.pending && (mine || canManage)}
                                                onSelect={() => setSelected((s) => (s === m.id ? null : m.id))}
                                                onDelete={() => {
                                                    setSelected(null);
                                                    remove.mutate(m.id);
                                                }}
                                                onOpenExpense={setViewing}
                                            />
                                        </div>
                                    );
                                })
                            )}
                        </div>
                        {newBelow && (
                            <button
                                onClick={scrollToBottom}
                                className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-fg shadow-pop"
                            >
                                <ArrowDown className="h-3.5 w-3.5" /> New messages
                            </button>
                        )}
                    </div>

                    {group.archived ? (
                        <p className="flex items-center justify-center gap-2 border-t border-border px-4 py-4 pb-safe text-sm text-muted">
                            <Lock className="h-4 w-4" /> This group is archived, so the chat is read-only.
                        </p>
                    ) : (
                        <form onSubmit={submit} className="border-t border-border px-3 pt-2.5" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
                            {picking && (
                                <ExpensePicker
                                    expenses={recent}
                                    loading={expenses.isLoading}
                                    onPick={(e) => {
                                        setAttached({ id: e.id, description: e.description, amount: e.amount, currency: e.currency });
                                        setPicking(false);
                                        inputRef.current?.focus();
                                    }}
                                />
                            )}
                            {attached && (
                                <div className="mb-2 flex items-center gap-2 rounded-xl bg-brand-soft py-1.5 pr-1.5 pl-3 text-xs text-brand-ink">
                                    <Receipt className="h-3.5 w-3.5 shrink-0" />
                                    <span className="min-w-0 truncate">
                                        About <b>{attached.description}</b>
                                    </span>
                                    <span className="ml-auto shrink-0 font-semibold tabular">{money(attached.amount, attached.currency)}</span>
                                    <button type="button" onClick={() => setAttached(null)} className="rounded-md p-1 hover:bg-black/10" aria-label="Don't attach this expense">
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>
                            )}
                            <div className="flex items-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setPicking((p) => !p)}
                                    className={clsx('flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition', picking ? 'bg-brand-soft text-brand-ink' : 'text-muted hover:bg-surface-2 hover:text-fg')}
                                    aria-label="Talk about an expense"
                                    aria-expanded={picking}
                                    title="Talk about an expense"
                                >
                                    <Receipt className="h-5 w-5" />
                                </button>
                                <textarea
                                    ref={inputRef}
                                    rows={1}
                                    value={body}
                                    maxLength={MAX}
                                    onChange={(e) => {
                                        setBody(e.target.value);
                                        grow(e.target);
                                    }}
                                    onKeyDown={onKeyDown}
                                    placeholder={attached ? 'Say something about it…' : 'Message the group…'}
                                    aria-label="Message"
                                    className="max-h-[140px] min-h-11 flex-1 resize-none rounded-xl border border-border bg-surface-2 px-3.5 py-2.5 text-[15px] leading-snug text-fg placeholder:text-subtle transition focus:border-brand focus:bg-surface focus:ring-3 focus:ring-brand/15 focus:outline-none"
                                />
                                <button
                                    type="submit"
                                    disabled={!body.trim()}
                                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand text-brand-fg shadow-sm transition hover:brightness-110 disabled:opacity-40 disabled:shadow-none"
                                    aria-label="Send"
                                >
                                    <Send className="h-5 w-5" />
                                </button>
                            </div>
                            {body.length > MAX - 200 && <p className="mt-1 text-right text-[11px] text-subtle tabular">{MAX - body.length} left</p>}
                        </form>
                    )}

                    {viewing && (
                        <ExpenseDetailDialog
                            expenseId={viewing}
                            ctx={ctx}
                            onClose={() => setViewing(null)}
                            onDiscuss={
                                group.archived
                                    ? undefined
                                    : () => {
                                          const e = recent.find((x) => x.id === viewing);
                                          const fromChat = messages.find((m) => m.expense?.id === viewing)?.expense;
                                          const src = e ?? fromChat;
                                          if (src) setAttached({ id: src.id, description: src.description, amount: src.amount, currency: src.currency });
                                          setViewing(null);
                                          inputRef.current?.focus();
                                      }
                            }
                        />
                    )}
                </D.Content>
            </D.Portal>
        </D.Root>
    );
}

function Bubble({
    m,
    mine,
    first,
    last,
    selected,
    canDelete,
    onSelect,
    onDelete,
    onOpenExpense
}: {
    m: ChatMessage;
    mine: boolean;
    first: boolean;
    last: boolean;
    selected: boolean;
    canDelete: boolean;
    onSelect: () => void;
    onDelete: () => void;
    onOpenExpense: (id: string) => void;
}) {
    const name = m.author?.name ?? 'Former member';
    return (
        <div className={clsx('group flex gap-2', mine ? 'justify-end' : 'justify-start', first ? 'mt-3' : 'mt-0.5')}>
            {!mine && <div className="w-7 shrink-0 self-end">{last && <Avatar name={name} src={m.author?.avatarUrl} size="sm" muted={!m.author} />}</div>}
            <div className={clsx('flex max-w-[80%] min-w-0 flex-col', mine ? 'items-end' : 'items-start')}>
                {!mine && first && <p className="mb-0.5 ml-1 text-xs font-semibold text-muted">{name}</p>}
                <div className="flex items-center gap-1">
                    {mine && canDelete && <DeleteHint onClick={onSelect} />}
                    <div
                        onClick={canDelete ? onSelect : undefined}
                        className={clsx(
                            'min-w-0 rounded-[18px] px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap',
                            mine ? 'bg-brand text-brand-fg' : 'bg-surface-2 text-fg',
                            mine ? (last ? 'rounded-br-md' : '') : last ? 'rounded-bl-md' : '',
                            m.pending && 'opacity-60',
                            selected && 'ring-2 ring-brand/40',
                            canDelete && 'cursor-pointer'
                        )}
                    >
                        {m.expense && (
                            <button
                                type="button"
                                disabled={m.expense.deleted}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenExpense(m.expense!.id);
                                }}
                                className={clsx(
                                    '-mx-1 mb-1.5 flex w-[calc(100%+0.5rem)] min-w-48 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs transition',
                                    mine ? 'bg-black/15 hover:bg-black/25' : 'border border-border bg-surface hover:border-brand/50',
                                    m.expense.deleted && 'cursor-default opacity-70'
                                )}
                                aria-label={`Expense: ${m.expense.description}, ${money(m.expense.amount, m.expense.currency)}`}
                            >
                                <Receipt className="h-3.5 w-3.5 shrink-0 opacity-80" />
                                <span className={clsx('min-w-0 truncate font-semibold', m.expense.deleted && 'line-through')}>{m.expense.description}</span>
                                <span className="ml-auto shrink-0 tabular opacity-85">{m.expense.deleted ? 'deleted' : money(m.expense.amount, m.expense.currency)}</span>
                            </button>
                        )}
                        {m.body}
                    </div>
                    {!mine && canDelete && <DeleteHint onClick={onSelect} />}
                </div>
                {(last || selected) && (
                    <p className={clsx('mt-0.5 flex items-center gap-2 px-1 text-[11px] text-subtle', mine && 'flex-row-reverse')}>
                        <span>{m.pending ? 'Sending…' : clock(m.createdAt)}</span>
                        {selected && (
                            <button onClick={onDelete} className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-owe hover:bg-owe-soft">
                                <Trash2 className="h-3 w-3" /> Delete{mine ? '' : ` ${name.split(' ')[0]}'s message`}
                            </button>
                        )}
                    </p>
                )}
            </div>
        </div>
    );
}

/** Desktop: a quiet trash button on hover. Phones tap the bubble instead. */
function DeleteHint({ onClick }: { onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="hidden rounded-lg p-1.5 text-subtle opacity-0 transition group-hover:opacity-100 hover:bg-surface-2 hover:text-owe focus-visible:opacity-100 md:block"
            aria-label="Message options"
        >
            <Trash2 className="h-3.5 w-3.5" />
        </button>
    );
}

function ExpensePicker({ expenses, loading, onPick }: { expenses: Expense[]; loading: boolean; onPick: (e: Expense) => void }) {
    const [q, setQ] = useState('');
    const shown = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return (needle ? expenses.filter((e) => e.description.toLowerCase().includes(needle)) : expenses).slice(0, 30);
    }, [expenses, q]);

    return (
        <div className="mb-2 overflow-hidden rounded-2xl border border-border bg-surface shadow-card animate-up">
            <label className="flex items-center gap-2 border-b border-border px-3">
                <Search className="h-4 w-4 text-subtle" />
                <input
                    autoFocus
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Which expense?"
                    className="h-10 flex-1 bg-transparent text-sm placeholder:text-subtle focus:outline-none"
                    aria-label="Search expenses"
                />
            </label>
            <ul className="max-h-56 overflow-y-auto p-1">
                {loading ? (
                    <li className="space-y-2 p-2">
                        <Skeleton className="h-8 w-full" />
                        <Skeleton className="h-8 w-full" />
                    </li>
                ) : !shown.length ? (
                    <li className="px-3 py-4 text-center text-sm text-muted">{expenses.length ? 'No expense matches that.' : 'No expenses yet.'}</li>
                ) : (
                    shown.map((e) => (
                        <li key={e.id}>
                            <button type="button" onClick={() => onPick(e)} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-surface-2">
                                <CategoryIcon category={e.category} className="h-8 w-8" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{e.description}</span>
                                    <span className="block text-xs text-muted">{shortDate(e.date)}</span>
                                </span>
                                <span className="text-sm font-semibold tabular">{money(e.amount, e.currency)}</span>
                            </button>
                        </li>
                    ))
                )}
            </ul>
        </div>
    );
}

const STARTERS = ['Can everyone check the latest expenses?', "I've paid my share, please confirm.", 'Who has the receipt for this?'];

function EmptyChat({ archived, onPick }: { archived: boolean; onPick: (text: string) => void }) {
    return (
        <div className="flex h-full flex-col items-center justify-center px-6 py-10 text-center">
            <span className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-soft text-brand-ink">
                <MessageCircle className="h-7 w-7" />
            </span>
            <p className="font-semibold">No messages yet</p>
            <p className="mt-1 max-w-64 text-sm text-muted">
                {archived ? 'Nobody chatted in this group.' : 'Ask about an expense, or nudge someone to settle up. Tap the receipt to point at an expense.'}
            </p>
            {!archived && (
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                    {STARTERS.map((s) => (
                        <button key={s} type="button" onClick={() => onPick(s)} className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted transition hover:border-brand/50 hover:text-fg">
                            {s}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

function ChatSkeleton() {
    return (
        <div className="space-y-3 pt-4" aria-hidden>
            {['w-3/5', 'w-2/5', 'w-3/4', 'w-1/2'].map((w, i) => (
                <div key={i} className={clsx('flex', i % 2 ? 'justify-end' : 'justify-start')}>
                    <Skeleton className={clsx('h-10 rounded-2xl', w)} />
                </div>
            ))}
        </div>
    );
}
