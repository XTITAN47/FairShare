import { Prisma } from '../generated/prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Unread chat messages per group for one user: messages by others since the user
 * last opened the chat (or joined). One query for all groups, for the group lists.
 */
export async function unreadByGroup(prisma: PrismaService, userId: string, groupId?: string): Promise<Map<string, number>> {
    const rows = await prisma.$queryRaw<{ groupId: string; n: number }[]>`
        SELECT gm."groupId", COUNT(msg."id")::int AS n
        FROM "GroupMember" gm
        JOIN "GroupMessage" msg ON msg."groupId" = gm."groupId"
        WHERE gm."userId" = ${userId}
          AND gm."leftAt" IS NULL
          ${groupId ? Prisma.sql`AND gm."groupId" = ${groupId}` : Prisma.empty}
          AND msg."deletedAt" IS NULL
          AND msg."createdAt" > COALESCE(gm."chatReadAt", gm."joinedAt")
          AND (msg."authorUserId" IS NULL OR msg."authorUserId" <> ${userId})
        GROUP BY gm."groupId"`;
    return new Map(rows.map((r) => [r.groupId, Number(r.n)]));
}
