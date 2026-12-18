import { SERVER_EVENTS } from '@fairshare/shared/events';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import { API_URL, getAccessToken, refreshSession } from './api';
import { isChatOpen, removeMessage, setUnread, upsertMessage } from './chat';
import { keys } from './queries';
import type { ChatMessage, HomeSummary } from './types';

// When the web app reaches the API through its own domain (Vercel rewrite), WebSockets can't
// follow, so live updates connect to the API host directly. They authenticate with the access
// token, not the cookie, so the cross-site cookie problem doesn't apply to them.
const SOCKET_URL = (import.meta.env.VITE_SOCKET_URL || new URL(API_URL, window.location.origin).origin).replace(/\/+$/, '');

/**
 * One socket per signed-in session. The server pushes group changes; the app only
 * invalidates the affected queries, so the data still comes from the REST API.
 */
export function useLiveUpdates(userId: string | undefined) {
    const qc = useQueryClient();
    const navigate = useNavigate();
    const navigateRef = useRef(navigate);
    navigateRef.current = navigate;

    useEffect(() => {
        if (!userId) return;
        const socket: Socket = io(SOCKET_URL, {
            transports: ['websocket'],
            auth: (cb) => cb({ token: getAccessToken() })
        });

        // After a dropped connection, anything said in the meantime was missed.
        let connectedBefore = false;
        socket.on('connect', () => {
            if (connectedBefore) {
                qc.invalidateQueries({ queryKey: ['chat'] });
                qc.invalidateQueries({ queryKey: keys.summary });
            }
            connectedBefore = true;
        });

        socket.on(SERVER_EVENTS.messageCreated, ({ chatMessage: m }: { chatMessage: ChatMessage }) => {
            upsertMessage(qc, m);
            if (m.author?.id === userId || isChatOpen(m.groupId)) return;
            setUnread(qc, m.groupId, (n) => n + 1);
            const group = qc.getQueryData<HomeSummary>(keys.summary)?.groups.find((g) => g.id === m.groupId);
            toast(`${m.author?.name ?? 'Someone'}${group ? ` in ${group.name}` : ''}`, {
                description: m.body.length > 120 ? `${m.body.slice(0, 120)}…` : m.body,
                action: { label: 'Open', onClick: () => navigateRef.current(`/groups/${m.groupId}?chat=1`) }
            });
        });
        socket.on(SERVER_EVENTS.messageDeleted, ({ groupId, entityId }: { groupId: string; entityId: string }) => {
            removeMessage(qc, groupId, entityId);
            // It may have been one we hadn't read; the server knows the true count.
            if (!isChatOpen(groupId)) qc.invalidateQueries({ queryKey: keys.summary });
        });

        socket.on('connect_error', async () => {
            // Usually an expired access token: refresh and let socket.io retry.
            await refreshSession();
        });

        const touchGroup = (payload: { groupId?: string; entityId?: string } & Record<string, unknown>) => {
            const groupId = (payload.groupId as string | undefined) ?? ((payload.expense as { groupId?: string } | undefined)?.groupId);
            if (groupId) qc.invalidateQueries({ queryKey: ['group', groupId] });
            qc.invalidateQueries({ queryKey: keys.summary });
            qc.invalidateQueries({ queryKey: keys.groups });
            qc.invalidateQueries({ queryKey: ['activity'] });
        };

        for (const event of [
            SERVER_EVENTS.groupUpdated,
            SERVER_EVENTS.memberJoined,
            SERVER_EVENTS.memberLeft,
            SERVER_EVENTS.expenseCreated,
            SERVER_EVENTS.expenseUpdated,
            SERVER_EVENTS.expenseDeleted,
            SERVER_EVENTS.paymentCreated,
            SERVER_EVENTS.paymentUpdated
        ]) {
            socket.on(event, touchGroup);
        }
        socket.on(SERVER_EVENTS.groupDeleted, () => {
            qc.invalidateQueries({ queryKey: keys.groups });
            qc.invalidateQueries({ queryKey: keys.summary });
        });
        socket.on(SERVER_EVENTS.inviteReceived, () => {
            qc.invalidateQueries({ queryKey: keys.invites });
            qc.invalidateQueries({ queryKey: keys.summary });
        });
        socket.on(SERVER_EVENTS.notification, (n: { title: string; body: string }) => {
            qc.invalidateQueries({ queryKey: keys.notifications });
            toast(n.title, { description: n.body });
        });

        return () => {
            socket.close();
        };
    }, [userId, qc]);
}
