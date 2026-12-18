import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { keys } from './queries';
import type { ChatMessage, GroupSummary, HomeSummary, Page } from './types';

type ChatPages = InfiniteData<Page<ChatMessage>, string>;

/** Which group's chat is open on screen, so live updates don't count its messages as unread. */
let openChatGroupId: string | null = null;
export const setOpenChat = (groupId: string | null) => {
    openChatGroupId = groupId;
};
export const isChatOpen = (groupId: string) => openChatGroupId === groupId;

/**
 * Puts a message into the cached chat (if that chat was loaded), replacing a pending
 * copy of it. The server's echo of our own message and the POST response can arrive
 * in either order; both end up as one message.
 */
export function upsertMessage(qc: QueryClient, m: ChatMessage, replaceId?: string) {
    qc.setQueryData<ChatPages>(keys.chat(m.groupId), (old) => {
        if (!old?.pages.length) return old;
        const isEcho = (x: ChatMessage) => x.pending && !m.pending && x.author?.id === m.author?.id && x.body === m.body;
        const pages = old.pages.map((p) => ({ ...p, items: p.items.filter((x) => x.id !== m.id && x.id !== replaceId && !isEcho(x)) }));
        pages[0] = { ...pages[0]!, items: [m, ...pages[0]!.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
        return { ...old, pages };
    });
}

export function removeMessage(qc: QueryClient, groupId: string, id: string) {
    qc.setQueryData<ChatPages>(keys.chat(groupId), (old) =>
        old ? { ...old, pages: old.pages.map((p) => ({ ...p, items: p.items.filter((x) => x.id !== id) })) } : old
    );
}

/** Adjusts the unread badge in the cached group lists without refetching them. */
export function setUnread(qc: QueryClient, groupId: string, next: (n: number) => number) {
    const patch = (groups: GroupSummary[]) => groups.map((g) => (g.id === groupId ? { ...g, chatUnread: Math.max(0, next(g.chatUnread ?? 0)) } : g));
    qc.setQueryData<GroupSummary[]>(keys.groups, (old) => (old ? patch(old) : old));
    qc.setQueryData<HomeSummary>(keys.summary, (old) => (old ? { ...old, groups: patch(old.groups) } : old));
}
