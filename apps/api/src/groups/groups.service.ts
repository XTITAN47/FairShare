import { HttpStatus, Injectable } from '@nestjs/common';
import {
    SERVER_EVENTS,
    type CreateGroupInput,
    type InviteMemberInput,
    type UpdateGroupInput
} from '@fairshare/shared';
import { randomBytes } from 'node:crypto';
import { ActivityService } from '../activity/activity.service';
import { BalancesService } from '../balances/balances.service';
import { AppError, badRequest, conflict, forbidden, notFound } from '../common/errors';
import { GroupRole } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService, Tx } from '../prisma/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';
import { unreadByGroup } from '../chat/unread';

export interface MemberContext {
    groupId: string;
    memberId: string;
    role: GroupRole;
    group: { id: string; name: string; currency: string; simplifyDebts: boolean; archivedAt: Date | null; createdById: string | null };
}

const canManage = (role: GroupRole) => role === 'OWNER' || role === 'ADMIN';

const newInviteToken = () => randomBytes(18).toString('base64url');

const verifiedContact = { email: true, emailVerifiedAt: true, phone: true, phoneVerifiedAt: true } as const;

/** Invites sent to an email or phone match only once the user has verified that address. */
function contactMatch(me: { email: string | null; emailVerifiedAt: Date | null; phone: string | null; phoneVerifiedAt: Date | null }) {
    return [...(me.email && me.emailVerifiedAt ? [{ email: me.email }] : []), ...(me.phone && me.phoneVerifiedAt ? [{ phone: me.phone }] : [])];
}

@Injectable()
export class GroupsService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly balances: BalancesService,
        private readonly activity: ActivityService,
        private readonly notifications: NotificationsService,
        private readonly realtime: RealtimeGateway
    ) {}

    // ---------- access ----------

    /** Loads the caller's active membership or throws 404 (so outsiders can't probe ids). */
    async requireMember(groupId: string, userId: string): Promise<MemberContext> {
        const member = await this.prisma.groupMember.findFirst({
            where: { groupId, userId, leftAt: null },
            select: {
                id: true,
                role: true,
                group: { select: { id: true, name: true, currency: true, simplifyDebts: true, archivedAt: true, createdById: true } }
            }
        });
        if (!member) throw notFound('Group');
        return { groupId, memberId: member.id, role: member.role, group: member.group };
    }

    async requireManager(groupId: string, userId: string): Promise<MemberContext> {
        const ctx = await this.requireMember(groupId, userId);
        if (!canManage(ctx.role)) throw forbidden('Only group admins can do that');
        return ctx;
    }

    // ---------- groups ----------

    async listForUser(userId: string) {
        const memberships = await this.prisma.groupMember.findMany({
            where: { userId, leftAt: null },
            select: {
                id: true,
                role: true,
                group: {
                    select: {
                        id: true,
                        name: true,
                        description: true,
                        currency: true,
                        simplifyDebts: true,
                        archivedAt: true,
                        createdAt: true,
                        updatedAt: true,
                        _count: { select: { members: { where: { leftAt: null } }, expenses: { where: { deletedAt: null } } } },
                        // A few faces for the group card; the rest show as a count.
                        members: {
                            where: { leftAt: null },
                            orderBy: { joinedAt: 'asc' },
                            take: 5,
                            select: { id: true, displayName: true, user: { select: { avatarUrl: true } } }
                        }
                    }
                }
            },
            orderBy: { group: { updatedAt: 'desc' } }
        });

        const balances = await this.balances.balancesByMember(memberships.map((m) => m.id));
        const totals = await this.prisma.expense.groupBy({
            by: ['groupId'],
            where: { groupId: { in: memberships.map((m) => m.group.id) }, deletedAt: null },
            _sum: { amount: true }
        });
        const totalByGroup = new Map(totals.map((t) => [t.groupId, Number(t._sum.amount ?? 0)]));
        // Last expense, payment or membership change, so lists can show the liveliest groups first.
        const latest = await this.prisma.activity.groupBy({
            by: ['groupId'],
            where: { groupId: { in: memberships.map((m) => m.group.id) } },
            _max: { createdAt: true }
        });
        const lastByGroup = new Map(latest.map((a) => [a.groupId, a._max.createdAt]));
        const unread = memberships.length ? await unreadByGroup(this.prisma, userId) : new Map<string, number>();

        return memberships.map((m) => ({
            id: m.group.id,
            name: m.group.name,
            description: m.group.description,
            currency: m.group.currency,
            simplifyDebts: m.group.simplifyDebts,
            archived: !!m.group.archivedAt,
            createdAt: m.group.createdAt,
            updatedAt: m.group.updatedAt,
            memberCount: m.group._count.members,
            expenseCount: m.group._count.expenses,
            totalSpent: totalByGroup.get(m.group.id) ?? 0,
            myMemberId: m.id,
            myRole: m.role,
            myBalance: balances[m.id] ?? 0,
            lastActivityAt: lastByGroup.get(m.group.id) ?? m.group.updatedAt,
            chatUnread: unread.get(m.group.id) ?? 0,
            membersPreview: m.group.members.map((x) => ({ id: x.id, name: x.displayName, avatarUrl: x.user?.avatarUrl ?? null }))
        }));
    }

    async create(userId: string, input: CreateGroupInput) {
        const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
        const group = await this.prisma.$transaction(async (tx) => {
            const created = await tx.group.create({
                data: {
                    name: input.name,
                    description: input.description || null,
                    currency: input.currency,
                    simplifyDebts: input.simplifyDebts,
                    createdById: userId,
                    inviteToken: newInviteToken(),
                    members: { create: { userId, displayName: user.name, role: 'OWNER' } }
                }
            });
            await this.activity.record(tx, { groupId: created.id, actorUserId: userId, type: 'group.created', data: { name: created.name } });
            return created;
        });
        this.realtime.joinGroup(userId, group.id);
        return this.detail(group.id, userId);
    }

    async detail(groupId: string, userId: string) {
        const ctx = await this.requireMember(groupId, userId);
        const group = await this.prisma.group.findUniqueOrThrow({
            where: { id: groupId },
            include: {
                members: {
                    orderBy: { joinedAt: 'asc' },
                    include: { user: { select: { id: true, name: true, avatarUrl: true, upiId: true, paymentQrUrl: true } } }
                }
            }
        });
        const balances = await this.balances.balancesByMember(group.members.map((m) => m.id));

        return {
            id: group.id,
            name: group.name,
            description: group.description,
            currency: group.currency,
            simplifyDebts: group.simplifyDebts,
            archived: !!group.archivedAt,
            createdAt: group.createdAt,
            // Only admins see the invite link token.
            inviteToken: canManage(ctx.role) ? group.inviteToken : null,
            me: { memberId: ctx.memberId, role: ctx.role },
            // Everyone who was ever in the group, so old expenses can still show names; apps hide leftAt members.
            members: group.members.map((m) => ({
                    id: m.id,
                    userId: m.userId,
                    name: m.user?.name ?? m.displayName,
                    avatarUrl: m.user?.avatarUrl ?? null,
                    upiId: m.user?.upiId ?? null,
                    paymentQrUrl: m.user?.paymentQrUrl ?? null,
                    role: m.role,
                    isPlaceholder: !m.userId,
                    leftAt: m.leftAt,
                    balance: balances[m.id] ?? 0
                }))
        };
    }

    async update(groupId: string, userId: string, input: UpdateGroupInput) {
        await this.requireManager(groupId, userId);
        const { archived, ...rest } = input;
        await this.prisma.$transaction(async (tx) => {
            await tx.group.update({
                where: { id: groupId },
                data: {
                    ...rest,
                    ...(archived === undefined ? {} : { archivedAt: archived ? new Date() : null })
                }
            });
            await this.activity.record(tx, { groupId, actorUserId: userId, type: 'group.updated', data: { fields: Object.keys(input) } });
        });
        this.realtime.toGroup(groupId, SERVER_EVENTS.groupUpdated, { actorUserId: userId });
        return this.detail(groupId, userId);
    }

    /** Owners can delete a group once everyone is settled up; otherwise archive it. */
    async remove(groupId: string, userId: string) {
        const ctx = await this.requireMember(groupId, userId);
        if (ctx.role !== 'OWNER') throw forbidden('Only the owner can delete the group');

        const balances = await this.balances.groupBalances(groupId);
        if (Object.values(balances).some((b) => b !== 0)) {
            throw conflict('UNSETTLED_BALANCES', 'Settle all balances before deleting the group, or archive it instead');
        }
        const members = await this.prisma.groupMember.findMany({ where: { groupId, leftAt: null }, select: { userId: true } });
        await this.prisma.group.delete({ where: { id: groupId } });

        this.realtime.toGroup(groupId, SERVER_EVENTS.groupDeleted, { actorUserId: userId, message: ctx.group.name });
        this.realtime.closeGroup(groupId);
        await this.notifications.notify(
            members.map((m) => m.userId).filter((id) => id !== userId),
            { type: 'group.deleted', title: 'Group deleted', body: `"${ctx.group.name}" was deleted by its owner.`, data: { groupId } }
        );
        return { deleted: true };
    }

    // ---------- members ----------

    async addPlaceholder(groupId: string, userId: string, name: string) {
        await this.requireMember(groupId, userId);
        const member = await this.prisma.$transaction(async (tx) => {
            const created = await tx.groupMember.create({ data: { groupId, displayName: name, role: 'MEMBER' } });
            await this.activity.record(tx, { groupId, actorUserId: userId, type: 'member.added', entityId: created.id, data: { name } });
            return created;
        });
        this.realtime.toGroup(groupId, SERVER_EVENTS.memberJoined, { actorUserId: userId, entityId: member.id });
        return { id: member.id, name: member.displayName, isPlaceholder: true };
    }

    async setRole(groupId: string, userId: string, memberId: string, role: 'ADMIN' | 'MEMBER') {
        const ctx = await this.requireMember(groupId, userId);
        if (ctx.role !== 'OWNER') throw forbidden('Only the owner can change roles');
        const target = await this.findActiveMember(groupId, memberId);
        if (target.role === 'OWNER') throw badRequest('OWNER_ROLE', 'Transfer ownership instead');
        if (!target.userId) throw badRequest('PLACEHOLDER', 'Placeholder members cannot be admins');
        await this.prisma.$transaction(async (tx) => {
            await tx.groupMember.update({ where: { id: memberId }, data: { role } });
            await this.activity.record(tx, { groupId, actorUserId: userId, type: 'member.role', entityId: memberId, data: { role } });
        });
        this.realtime.toGroup(groupId, SERVER_EVENTS.groupUpdated, { actorUserId: userId });
        return { id: memberId, role };
    }

    async transferOwnership(groupId: string, userId: string, memberId: string) {
        const ctx = await this.requireMember(groupId, userId);
        if (ctx.role !== 'OWNER') throw forbidden('Only the owner can transfer ownership');
        const target = await this.findActiveMember(groupId, memberId);
        if (!target.userId) throw badRequest('PLACEHOLDER', 'Pick a member who has an account');
        await this.prisma.$transaction([
            this.prisma.groupMember.update({ where: { id: ctx.memberId }, data: { role: 'ADMIN' } }),
            this.prisma.groupMember.update({ where: { id: memberId }, data: { role: 'OWNER' } })
        ]);
        this.realtime.toGroup(groupId, SERVER_EVENTS.groupUpdated, { actorUserId: userId });
        return { ok: true };
    }

    async removeMember(groupId: string, userId: string, memberId: string) {
        const ctx = await this.requireManager(groupId, userId);
        const target = await this.findActiveMember(groupId, memberId);
        if (target.id === ctx.memberId) throw badRequest('USE_LEAVE', 'Use "leave group" to remove yourself');
        if (target.role === 'OWNER') throw forbidden('The owner cannot be removed');
        await this.markLeft(groupId, target, userId, 'member.removed');
        if (target.userId) {
            await this.notifications.notify([target.userId], {
                type: 'member.removed',
                title: 'Removed from group',
                body: `You were removed from "${ctx.group.name}".`,
                data: { groupId }
            });
        }
        return { removed: true };
    }

    async leave(groupId: string, userId: string) {
        const ctx = await this.requireMember(groupId, userId);
        const target = await this.findActiveMember(groupId, ctx.memberId);
        if (ctx.role === 'OWNER') {
            const others = await this.prisma.groupMember.count({ where: { groupId, leftAt: null, userId: { not: null }, id: { not: ctx.memberId } } });
            if (others > 0) throw badRequest('OWNER_LEAVING', 'Make someone else the owner before leaving');
        }
        await this.markLeft(groupId, target, userId, 'member.left');
        return { left: true };
    }

    private async markLeft(
        groupId: string,
        target: { id: string; userId: string | null; displayName: string },
        actorUserId: string,
        type: 'member.left' | 'member.removed'
    ) {
        await this.prisma.$transaction(async (tx) => {
            const balance = await this.balances.memberBalance(target.id, tx);
            if (balance !== 0) {
                const amount = (Math.abs(balance) / 100).toFixed(2);
                throw new AppError(
                    HttpStatus.CONFLICT,
                    'UNSETTLED_BALANCE',
                    balance < 0 ? `Settle the ₹${amount} still owed before leaving` : `₹${amount} is still owed to this member. Settle up first`,
                    { balance }
                );
            }
            await tx.groupMember.update({ where: { id: target.id }, data: { leftAt: new Date() } });
            await this.activity.record(tx, { groupId, actorUserId, type, entityId: target.id, data: { name: target.displayName } });
        });
        this.realtime.toGroup(groupId, SERVER_EVENTS.memberLeft, { actorUserId, entityId: target.id, userId: target.userId });
        if (target.userId) this.realtime.leaveGroup(target.userId, groupId);
    }

    private async findActiveMember(groupId: string, memberId: string) {
        const member = await this.prisma.groupMember.findFirst({ where: { id: memberId, groupId, leftAt: null } });
        if (!member) throw notFound('Member');
        return member;
    }

    // ---------- invites ----------

    async invite(groupId: string, userId: string, input: InviteMemberInput) {
        const ctx = await this.requireMember(groupId, userId);
        const email = 'email' in input ? input.email : null;
        const phone = 'phone' in input ? input.phone : null;

        const invitee = await this.prisma.user.findFirst({
            // Only link to an account that has proved it owns the address; otherwise the invite waits for it.
            where: email ? { email, emailVerifiedAt: { not: null } } : { phone: phone!, phoneVerifiedAt: { not: null } },
            select: { id: true, name: true }
        });

        if (invitee) {
            const existing = await this.prisma.groupMember.findFirst({ where: { groupId, userId: invitee.id, leftAt: null } });
            if (existing) throw conflict('ALREADY_MEMBER', `${invitee.name} is already in this group`);
        }

        const pending = await this.prisma.invite.findFirst({
            where: {
                groupId,
                status: 'PENDING',
                OR: [invitee ? { userId: invitee.id } : undefined, email ? { email } : undefined, phone ? { phone } : undefined].filter(
                    (x): x is NonNullable<typeof x> => !!x
                )
            }
        });
        if (pending) throw conflict('ALREADY_INVITED', 'An invite is already pending for this person');

        const invite = await this.prisma.invite.create({
            data: { groupId, invitedById: userId, userId: invitee?.id ?? null, email, phone }
        });

        const inviter = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
        if (invitee) {
            this.realtime.toUser(invitee.id, SERVER_EVENTS.inviteReceived, { inviteId: invite.id, groupId, groupName: ctx.group.name });
            await this.notifications.notify([invitee.id], {
                type: 'invite.received',
                title: 'Group invite',
                body: `${inviter.name} invited you to "${ctx.group.name}".`,
                data: { inviteId: invite.id, groupId }
            });
        }

        return {
            id: invite.id,
            status: invite.status,
            registered: !!invitee,
            // Unregistered people see the invite once they sign up with this email/phone.
            message: invitee ? `Invite sent to ${invitee.name}` : 'Invite saved. They will see it when they sign up with that contact.'
        };
    }

    async listGroupInvites(groupId: string, userId: string) {
        await this.requireManager(groupId, userId);
        return this.prisma.invite.findMany({
            where: { groupId, status: 'PENDING' },
            select: { id: true, email: true, phone: true, createdAt: true, user: { select: { name: true } } },
            orderBy: { createdAt: 'desc' }
        });
    }

    async revokeInvite(groupId: string, userId: string, inviteId: string) {
        await this.requireManager(groupId, userId);
        const res = await this.prisma.invite.updateMany({
            where: { id: inviteId, groupId, status: 'PENDING' },
            data: { status: 'REVOKED', respondedAt: new Date() }
        });
        if (res.count === 0) throw notFound('Invite');
        return { revoked: true };
    }

    /** Pending invites addressed to the user directly or to their email/phone. */
    async myInvites(userId: string) {
        const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: verifiedContact });
        const invites = await this.prisma.invite.findMany({
            where: {
                status: 'PENDING',
                OR: [
                    { userId },
                    ...contactMatch(me),
                                    ]
            },
            include: {
                group: {
                    select: {
                        id: true,
                        name: true,
                        members: { where: { leftAt: null, userId: null }, select: { id: true, displayName: true } }
                    }
                },
                invitedBy: { select: { name: true } }
            },
            orderBy: { createdAt: 'desc' }
        });
        return invites.map((i) => ({
            id: i.id,
            groupId: i.group.id,
            groupName: i.group.name,
            invitedBy: i.invitedBy.name,
            createdAt: i.createdAt,
            placeholders: i.group.members.map((m) => ({ id: m.id, name: m.displayName }))
        }));
    }

    async respondToInvite(userId: string, inviteId: string, accept: boolean, claimMemberId?: string) {
        const me = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: verifiedContact });
        const invite = await this.prisma.invite.findFirst({
            where: {
                id: inviteId,
                status: 'PENDING',
                OR: [{ userId }, ...contactMatch(me)]
            }
        });
        if (!invite) throw notFound('Invite');

        if (!accept) {
            await this.prisma.invite.update({ where: { id: invite.id }, data: { status: 'DECLINED', userId, respondedAt: new Date() } });
            return { joined: false };
        }

        const result = await this.join(invite.groupId, userId, claimMemberId, async (tx) => {
            await tx.invite.update({ where: { id: invite.id }, data: { status: 'ACCEPTED', userId, respondedAt: new Date() } });
        });
        await this.notifications.notify([invite.invitedById], {
            type: 'invite.accepted',
            title: 'Invite accepted',
            body: `${result.name} joined "${result.groupName}".`,
            data: { groupId: invite.groupId }
        });
        return { joined: true, groupId: invite.groupId };
    }

    async previewInviteLink(token: string, userId: string) {
        const group = await this.prisma.group.findUnique({
            where: { inviteToken: token },
            select: {
                id: true,
                name: true,
                archivedAt: true,
                members: { where: { leftAt: null }, select: { id: true, userId: true, displayName: true } }
            }
        });
        if (!group || group.archivedAt) throw notFound('Invite link');
        return {
            groupId: group.id,
            groupName: group.name,
            memberCount: group.members.length,
            alreadyMember: group.members.some((m) => m.userId === userId),
            placeholders: group.members.filter((m) => !m.userId).map((m) => ({ id: m.id, name: m.displayName }))
        };
    }

    async joinByLink(token: string, userId: string, claimMemberId?: string) {
        const group = await this.prisma.group.findUnique({ where: { inviteToken: token }, select: { id: true, archivedAt: true } });
        if (!group || group.archivedAt) throw notFound('Invite link');
        await this.join(group.id, userId, claimMemberId);
        return { joined: true, groupId: group.id };
    }

    async resetInviteLink(groupId: string, userId: string) {
        await this.requireManager(groupId, userId);
        const group = await this.prisma.group.update({ where: { id: groupId }, data: { inviteToken: newInviteToken() } });
        return { inviteToken: group.inviteToken };
    }

    /** Adds the user to the group, re-activating an old membership or claiming a placeholder. */
    private async join(groupId: string, userId: string, claimMemberId?: string, extra?: (tx: Tx) => Promise<void>) {
        const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
        const group = await this.prisma.group.findUniqueOrThrow({ where: { id: groupId }, select: { name: true } });

        const memberId = await this.prisma.$transaction(async (tx) => {
            const existing = await tx.groupMember.findFirst({ where: { groupId, userId } });
            if (existing && !existing.leftAt) throw conflict('ALREADY_MEMBER', 'You are already in this group');

            let id: string;
            if (claimMemberId) {
                if (existing) throw badRequest('CANNOT_CLAIM', 'You already have history in this group');
                const placeholder = await tx.groupMember.findFirst({ where: { id: claimMemberId, groupId, userId: null, leftAt: null } });
                if (!placeholder) throw notFound('Placeholder member');
                id = (await tx.groupMember.update({ where: { id: placeholder.id }, data: { userId, displayName: user.name } })).id;
            } else if (existing) {
                id = (await tx.groupMember.update({ where: { id: existing.id }, data: { leftAt: null, role: 'MEMBER', displayName: user.name } })).id;
            } else {
                id = (await tx.groupMember.create({ data: { groupId, userId, displayName: user.name } })).id;
            }
            await extra?.(tx);
            await this.activity.record(tx, { groupId, actorUserId: userId, type: 'member.joined', entityId: id, data: { name: user.name, claimed: !!claimMemberId } });
            return id;
        });

        this.realtime.joinGroup(userId, groupId);
        this.realtime.toGroup(groupId, SERVER_EVENTS.memberJoined, { actorUserId: userId, entityId: memberId, message: user.name });
        return { memberId, name: user.name, groupName: group.name };
    }
}
