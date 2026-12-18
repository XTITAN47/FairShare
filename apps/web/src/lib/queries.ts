import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { del, get, patch, post, put } from './api';
import type { Activity, BalanceSummary, ChatMessage, Comment, Expense, GroupDetail, GroupSummary, HomeSummary, Invite, Notification, Page, Payment, SessionInfo } from './types';

/** One place for cache keys so live updates can invalidate exactly what changed. */
export const keys = {
    summary: ['me', 'summary'] as const,
    groups: ['groups'] as const,
    group: (id: string) => ['group', id] as const,
    expenses: (id: string, q = '') => ['group', id, 'expenses', q] as const,
    expense: (groupId: string, id: string) => ['group', groupId, 'expense', id] as const,
    comments: (groupId: string, id: string) => ['group', groupId, 'expense', id, 'comments'] as const,
    balances: (id: string) => ['group', id, 'balances'] as const,
    payments: (id: string) => ['group', id, 'payments'] as const,
    activity: (groupId?: string) => ['activity', groupId ?? 'all'] as const,
    invites: ['invites'] as const,
    notifications: ['notifications'] as const,
    sessions: ['sessions'] as const,
    // Outside the ['group', id] prefix so ledger changes don't refetch the chat.
    chat: (groupId: string) => ['chat', groupId] as const
};

export const useSummary = () => useQuery({ queryKey: keys.summary, queryFn: () => get<HomeSummary>('/me/summary') });
export const useGroups = () => useQuery({ queryKey: keys.groups, queryFn: () => get<GroupSummary[]>('/groups') });
export const useGroup = (id: string) => useQuery({ queryKey: keys.group(id), queryFn: () => get<GroupDetail>(`/groups/${id}`) });
export const useBalances = (id: string) => useQuery({ queryKey: keys.balances(id), queryFn: () => get<BalanceSummary>(`/groups/${id}/balances`) });
export const usePayments = (id: string) => useQuery({ queryKey: keys.payments(id), queryFn: () => get<Payment[]>(`/groups/${id}/payments`) });
export const useExpense = (groupId: string, id: string | undefined) =>
    useQuery({ queryKey: keys.expense(groupId, id ?? ''), queryFn: () => get<Expense>(`/groups/${groupId}/expenses/${id}`), enabled: !!id });
export const useComments = (groupId: string, id: string) =>
    useQuery({ queryKey: keys.comments(groupId, id), queryFn: () => get<Comment[]>(`/groups/${groupId}/expenses/${id}/comments`) });
export const useNotifications = () =>
    useQuery({ queryKey: keys.notifications, queryFn: () => get<Page<Notification> & { unread: number }>('/notifications?limit=30') });
export const useSessions = () => useQuery({ queryKey: keys.sessions, queryFn: () => get<SessionInfo[]>('/auth/sessions') });
export const useInvites = () => useQuery({ queryKey: keys.invites, queryFn: () => get<Invite[]>('/invites') });

export function useExpenses(groupId: string, q: string) {
    return useInfiniteQuery({
        queryKey: keys.expenses(groupId, q),
        queryFn: ({ pageParam }) =>
            get<Page<Expense>>(`/groups/${groupId}/expenses?limit=30${pageParam ? `&cursor=${pageParam}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined
    });
}

/** Group chat, newest page first. Live updates add new messages straight into this cache. */
export function useChat(groupId: string) {
    return useInfiniteQuery({
        queryKey: keys.chat(groupId),
        queryFn: ({ pageParam }) => get<Page<ChatMessage>>(`/groups/${groupId}/messages?limit=40${pageParam ? `&cursor=${pageParam}` : ''}`),
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined
    });
}

export function useActivity(groupId?: string) {
    return useInfiniteQuery({
        queryKey: keys.activity(groupId),
        queryFn: ({ pageParam }) => get<Page<Activity>>(`/activity?limit=30${groupId ? `&groupId=${groupId}` : ''}${pageParam ? `&cursor=${pageParam}` : ''}`),
        initialPageParam: '',
        getNextPageParam: (last) => last.nextCursor ?? undefined
    });
}

/** After any write in a group, everything derived from its ledger may be stale. */
export function useInvalidateGroup() {
    const qc = useQueryClient();
    return (groupId: string) =>
        Promise.all([
            qc.invalidateQueries({ queryKey: ['group', groupId] }),
            qc.invalidateQueries({ queryKey: keys.summary }),
            qc.invalidateQueries({ queryKey: keys.groups }),
            qc.invalidateQueries({ queryKey: ['activity'] })
        ]);
}

export function useGroupMutation<TVars, TResult = unknown>(groupId: string, fn: (vars: TVars) => Promise<TResult>) {
    const invalidate = useInvalidateGroup();
    return useMutation({ mutationFn: fn, onSuccess: () => invalidate(groupId) });
}

export const groupApi = {
    create: (body: { name: string; description?: string; currency?: string }) => post<GroupDetail>('/groups', body),
    update: (id: string, body: Record<string, unknown>) => patch<GroupDetail>(`/groups/${id}`, body),
    remove: (id: string) => del(`/groups/${id}`),
    leave: (id: string) => post(`/groups/${id}/leave`),
    addPlaceholder: (id: string, name: string) => post(`/groups/${id}/members`, { name }),
    removeMember: (id: string, memberId: string) => del(`/groups/${id}/members/${memberId}`),
    setRole: (id: string, memberId: string, role: 'ADMIN' | 'MEMBER') => patch(`/groups/${id}/members/${memberId}`, { role }),
    transferOwnership: (id: string, memberId: string) => post(`/groups/${id}/transfer-ownership`, { memberId }),
    invite: (id: string, body: { email: string } | { phone: string }) => post<{ registered: boolean }>(`/groups/${id}/invites`, body),
    resetLink: (id: string) => post<{ inviteToken: string }>(`/groups/${id}/invite-link/reset`),
    respondInvite: (inviteId: string, accept: boolean, claimMemberId?: string) => post(`/invites/${inviteId}/respond`, { accept, claimMemberId })
};

export const expenseApi = {
    create: (groupId: string, body: unknown) => post<Expense>(`/groups/${groupId}/expenses`, body),
    update: (groupId: string, id: string, body: unknown) => put<Expense>(`/groups/${groupId}/expenses/${id}`, body),
    remove: (groupId: string, id: string) => del(`/groups/${groupId}/expenses/${id}`),
    restore: (groupId: string, id: string) => post(`/groups/${groupId}/expenses/${id}/restore`),
    comment: (groupId: string, id: string, body: string) => post<Comment>(`/groups/${groupId}/expenses/${id}/comments`, { body })
};

export const chatApi = {
    send: (groupId: string, body: { body: string; expenseId?: string }) => post<ChatMessage>(`/groups/${groupId}/messages`, body),
    remove: (groupId: string, id: string) => del(`/groups/${groupId}/messages/${id}`),
    read: (groupId: string) => post(`/groups/${groupId}/messages/read`)
};

export const paymentApi = {
    create: (groupId: string, body: { fromMemberId: string; toMemberId: string; amount: number; method: string; note?: string }) =>
        post<Payment>(`/groups/${groupId}/payments`, body),
    respond: (groupId: string, id: string, action: 'CONFIRM' | 'REJECT' | 'CANCEL') => post<Payment>(`/groups/${groupId}/payments/${id}/respond`, { action })
};
