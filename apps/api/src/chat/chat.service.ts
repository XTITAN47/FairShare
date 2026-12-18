import { Injectable } from '@nestjs/common';
import { SERVER_EVENTS, type SendMessageInput } from '@fairshare/shared';
import { badRequest, forbidden, notFound } from '../common/errors';
import { Prisma } from '../generated/prisma/client';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { unreadByGroup } from './unread';

const messageInclude = {
    author: { select: { id: true, name: true, avatarUrl: true } },
    expense: { select: { id: true, description: true, amount: true, currency: true, deletedAt: true } }
} satisfies Prisma.GroupMessageInclude;

type MessageRow = Prisma.GroupMessageGetPayload<{ include: typeof messageInclude }>;

const toDto = (m: MessageRow) => ({
    id: m.id,
    groupId: m.groupId,
    body: m.body,
    createdAt: m.createdAt,
    author: m.author,
    expense: m.expense
        ? { id: m.expense.id, description: m.expense.description, amount: m.expense.amount, currency: m.expense.currency, deleted: !!m.expense.deletedAt }
        : null
});

/**
 * Group chat. Messages go out to the group's socket room as they are written; the
 * apps keep the list in their cache and only page older messages over REST.
 */
@Injectable()
export class ChatService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly groups: GroupsService,
        private readonly realtime: RealtimeGateway
    ) {}

    /** Newest first; `cursor` is the oldest message the client already has. */
    async list(groupId: string, userId: string, q: { cursor?: string; limit: number }) {
        await this.groups.requireMember(groupId, userId);
        const rows = await this.prisma.groupMessage.findMany({
            where: { groupId, deletedAt: null },
            include: messageInclude,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: q.limit + 1,
            ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {})
        });
        return {
            items: rows.slice(0, q.limit).map(toDto),
            nextCursor: rows.length > q.limit ? rows[q.limit - 1]!.id : null
        };
    }

    async send(groupId: string, userId: string, input: SendMessageInput) {
        const ctx = await this.groups.requireMember(groupId, userId);
        if (ctx.group.archivedAt) throw badRequest('GROUP_ARCHIVED', 'This group is archived. Unarchive it to chat.');
        if (input.expenseId) {
            const expense = await this.prisma.expense.findFirst({ where: { id: input.expenseId, groupId, deletedAt: null }, select: { id: true } });
            if (!expense) throw notFound('Expense');
        }
        const [message] = await this.prisma.$transaction([
            this.prisma.groupMessage.create({
                data: { groupId, authorUserId: userId, body: input.body, expenseId: input.expenseId ?? null },
                include: messageInclude
            }),
            // Writing in the chat means you've seen it.
            this.prisma.groupMember.update({ where: { id: ctx.memberId }, data: { chatReadAt: new Date() } })
        ]);
        const dto = toDto(message);
        this.realtime.toGroup(groupId, SERVER_EVENTS.messageCreated, { actorUserId: userId, entityId: dto.id, chatMessage: dto });
        return dto;
    }

    /** Authors delete their own messages; owners and admins can remove any. */
    async remove(groupId: string, userId: string, messageId: string) {
        const ctx = await this.groups.requireMember(groupId, userId);
        const message = await this.prisma.groupMessage.findFirst({ where: { id: messageId, groupId, deletedAt: null }, select: { authorUserId: true } });
        if (!message) throw notFound('Message');
        if (message.authorUserId !== userId && ctx.role === 'MEMBER') throw forbidden('You can only delete your own messages');
        await this.prisma.groupMessage.update({ where: { id: messageId }, data: { deletedAt: new Date() } });
        this.realtime.toGroup(groupId, SERVER_EVENTS.messageDeleted, { actorUserId: userId, entityId: messageId });
        return { deleted: true };
    }

    async markRead(groupId: string, userId: string) {
        const ctx = await this.groups.requireMember(groupId, userId);
        await this.prisma.groupMember.update({ where: { id: ctx.memberId }, data: { chatReadAt: new Date() } });
        return { unread: 0 };
    }

    async unread(groupId: string, userId: string) {
        await this.groups.requireMember(groupId, userId);
        const counts = await unreadByGroup(this.prisma, userId, groupId);
        return { unread: counts.get(groupId) ?? 0 };
    }
}
