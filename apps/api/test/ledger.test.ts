import type { INestApplication } from '@nestjs/common';
import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from './helpers/app';
import { makeUser, type TestUser } from './helpers/users';

let app: INestApplication;
let baseUrl: string;
let alice: TestUser, bob: TestUser, carol: TestUser, mallory: TestUser;
let groupId: string;
const memberOf: Record<string, string> = {};

const api = () => request(app.getHttpServer());

function connect(user?: TestUser): Promise<Socket> {
    return new Promise((resolve, reject) => {
        const socket = ioClient(baseUrl, { auth: user ? { token: user.token } : {}, transports: ['websocket'], reconnection: false });
        socket.on('connect', () => {
            // The server disconnects unauthenticated sockets right after connecting.
            setTimeout(() => (socket.connected ? resolve(socket) : reject(new Error('disconnected'))), 150);
        });
        socket.on('connect_error', reject);
    });
}

const waitFor = <T>(socket: Socket, event: string, ms = 3000) =>
    new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
        socket.once(event, (data: T) => {
            clearTimeout(t);
            resolve(data);
        });
    });

beforeAll(async () => {
    ({ app } = await createTestApp());
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    [alice, bob, carol, mallory] = await Promise.all([
        makeUser(app, 'Alice'),
        makeUser(app, 'Bob'),
        makeUser(app, 'Carol', { phone: '+919000000003' }),
        makeUser(app, 'Mallory')
    ]);
});

afterAll(async () => {
    await app?.close();
});

describe('groups and membership', () => {
    it('requires a token', async () => {
        await api().get('/api/v1/groups').expect(401);
        await api().get('/api/v1/groups').set({ Authorization: 'Bearer nope' }).expect(401);
    });

    it('creates a group with the creator as owner', async () => {
        const res = await api().post('/api/v1/groups').set(alice.auth).send({ name: 'Goa trip' }).expect(201);
        groupId = res.body.id;
        expect(res.body.me.role).toBe('OWNER');
        expect(res.body.currency).toBe('INR');
        memberOf.alice = res.body.me.memberId;
    });

    it('hides groups from outsiders', async () => {
        await api().get(`/api/v1/groups/${groupId}`).set(mallory.auth).expect(404);
        await api().post(`/api/v1/groups/${groupId}/invites`).set(mallory.auth).send({ email: 'mallory@test.dev' }).expect(404);
    });

    it('invites by email and phone, and the invitee accepts', async () => {
        const inv = await api().post(`/api/v1/groups/${groupId}/invites`).set(alice.auth).send({ email: 'bob@test.dev' }).expect(201);
        expect(inv.body.registered).toBe(true);
        await api().post(`/api/v1/groups/${groupId}/invites`).set(alice.auth).send({ email: 'bob@test.dev' }).expect(409);

        const mine = await api().get('/api/v1/invites').set(bob.auth).expect(200);
        expect(mine.body).toHaveLength(1);
        await api().post(`/api/v1/invites/${mine.body[0].id}/respond`).set(bob.auth).send({ accept: true }).expect(200);

        // Invite to an email nobody has yet; it shows up once that person exists.
        const pending = await api().post(`/api/v1/groups/${groupId}/invites`).set(alice.auth).send({ email: 'dave@test.dev' }).expect(201);
        expect(pending.body.registered).toBe(false);
        const dave = await makeUser(app, 'Dave');
        const daveInvites = await api().get('/api/v1/invites').set(dave.auth).expect(200);
        expect(daveInvites.body.map((i: { groupName: string }) => i.groupName)).toEqual(['Goa trip']);
        await api().post(`/api/v1/invites/${daveInvites.body[0].id}/respond`).set(dave.auth).send({ accept: false }).expect(200);
    });

    it('lets carol join by link and claim a placeholder', async () => {
        const ph = await api().post(`/api/v1/groups/${groupId}/members`).set(alice.auth).send({ name: 'Carol (no app yet)' }).expect(201);
        const detail = await api().get(`/api/v1/groups/${groupId}`).set(alice.auth).expect(200);
        const token = detail.body.inviteToken;
        expect(token).toBeTruthy();

        const bobView = await api().get(`/api/v1/groups/${groupId}`).set(bob.auth).expect(200);
        expect(bobView.body.inviteToken).toBeNull();

        const preview = await api().get(`/api/v1/groups/join/${token}`).set(carol.auth).expect(200);
        expect(preview.body.placeholders).toEqual([{ id: ph.body.id, name: 'Carol (no app yet)' }]);
        await api().post(`/api/v1/groups/join/${token}`).set(carol.auth).send({ claimMemberId: ph.body.id }).expect(200);
        await api().post(`/api/v1/groups/join/${token}`).set(carol.auth).send({}).expect(409);

        const after = await api().get(`/api/v1/groups/${groupId}`).set(carol.auth).expect(200);
        const names = after.body.members.map((m: { name: string }) => m.name);
        expect(names).toEqual(['Alice', 'Bob', 'Carol']);
        for (const m of after.body.members) memberOf[m.name.toLowerCase()] = m.id;
        expect(after.body.me.memberId).toBe(ph.body.id);
    });
});

describe('expenses, balances and payments', () => {
    let hotelId: string;

    it('rejects bad expenses', async () => {
        const bad = (body: object) => api().post(`/api/v1/groups/${groupId}/expenses`).set(alice.auth).send(body);
        await bad({ description: 'x', amount: 100, payers: [{ memberId: memberOf.alice, amount: 50 }], splitType: 'EQUAL', participants: [{ memberId: memberOf.alice }] }).expect(400);
        const outsiderGroup = await api().post('/api/v1/groups').set(mallory.auth).send({ name: 'Other' }).expect(201);
        const res = await bad({
            description: 'x',
            amount: 100,
            payers: [{ memberId: memberOf.alice, amount: 100 }],
            splitType: 'EQUAL',
            participants: [{ memberId: outsiderGroup.body.me.memberId }]
        }).expect(400);
        expect(res.body.code).toBe('UNKNOWN_MEMBER');
    });

    it('records expenses and pushes them live to members only', async () => {
        const bobSocket = await connect(bob);
        const mallorySocket = await connect(mallory);
        let malloryHeard = false;
        mallorySocket.on('expense:created', () => (malloryHeard = true));
        const heard = waitFor<{ expense: { description: string } }>(bobSocket, 'expense:created');

        const hotel = await api()
            .post(`/api/v1/groups/${groupId}/expenses`)
            .set(alice.auth)
            .send({
                description: 'Hotel',
                amount: 30000,
                category: 'TRAVEL',
                payers: [{ memberId: memberOf.alice, amount: 30000 }],
                splitType: 'EQUAL',
                participants: [{ memberId: memberOf.alice }, { memberId: memberOf.bob }, { memberId: memberOf.carol }]
            })
            .expect(201);
        hotelId = hotel.body.id;
        expect(hotel.body.shares.map((s: { amount: number }) => s.amount)).toEqual([10000, 10000, 10000]);
        expect((await heard).expense.description).toBe('Hotel');
        await new Promise((r) => setTimeout(r, 150));
        expect(malloryHeard).toBe(false);
        bobSocket.close();
        mallorySocket.close();

        await api()
            .post(`/api/v1/groups/${groupId}/expenses`)
            .set(bob.auth)
            .send({
                description: 'Scooters',
                amount: 9000,
                payers: [{ memberId: memberOf.bob, amount: 9000 }],
                splitType: 'SHARES',
                participants: [{ memberId: memberOf.bob, value: 2 }, { memberId: memberOf.alice, value: 1 }]
            })
            .expect(201);
    });

    it('refuses sockets without a valid token', async () => {
        await expect(connect()).rejects.toThrow();
    });

    it('computes balances and a simplified plan', async () => {
        const res = await api().get(`/api/v1/groups/${groupId}/balances`).set(carol.auth).expect(200);
        const bal = Object.fromEntries(res.body.balances.map((b: { memberId: string; amount: number }) => [b.memberId, b.amount]));
        expect(bal[memberOf.alice]).toBe(17000);
        expect(bal[memberOf.bob]).toBe(-7000);
        expect(bal[memberOf.carol]).toBe(-10000);
        expect(res.body.plan).toEqual([
            { fromMemberId: memberOf.carol, toMemberId: memberOf.alice, amount: 10000 },
            { fromMemberId: memberOf.bob, toMemberId: memberOf.alice, amount: 7000 }
        ]);

        const list = await api().get('/api/v1/groups').set(alice.auth).expect(200);
        expect(list.body[0]).toMatchObject({ name: 'Goa trip', myBalance: 17000, memberCount: 3, totalSpent: 39000 });
    });

    it('pays back with sender-records, receiver-confirms', async () => {
        const pay = await api()
            .post(`/api/v1/groups/${groupId}/payments`)
            .set(bob.auth)
            .send({ fromMemberId: memberOf.bob, toMemberId: memberOf.alice, amount: 7000 })
            .expect(201);
        expect(pay.body.status).toBe('PENDING');

        // Pending payments don't move balances yet.
        let res = await api().get(`/api/v1/groups/${groupId}/balances`).set(bob.auth).expect(200);
        expect(res.body.pending).toHaveLength(1);
        expect(res.body.plan).toHaveLength(2);

        await api().post(`/api/v1/groups/${groupId}/payments/${pay.body.id}/respond`).set(bob.auth).send({ action: 'CONFIRM' }).expect(403);
        await api().post(`/api/v1/groups/${groupId}/payments/${pay.body.id}/respond`).set(alice.auth).send({ action: 'CONFIRM' }).expect(200);
        await api().post(`/api/v1/groups/${groupId}/payments/${pay.body.id}/respond`).set(alice.auth).send({ action: 'CONFIRM' }).expect(400);

        res = await api().get(`/api/v1/groups/${groupId}/balances`).set(bob.auth).expect(200);
        expect(res.body.plan).toEqual([{ fromMemberId: memberOf.carol, toMemberId: memberOf.alice, amount: 10000 }]);

        // Mallory-style abuse: a plain member can't record a payment between two others.
        await api()
            .post(`/api/v1/groups/${groupId}/payments`)
            .set(carol.auth)
            .send({ fromMemberId: memberOf.bob, toMemberId: memberOf.alice, amount: 100 })
            .expect(403);
    });

    it('only lets members with a zero balance leave', async () => {
        const blocked = await api().post(`/api/v1/groups/${groupId}/leave`).set(carol.auth).expect(409);
        expect(blocked.body.code).toBe('UNSETTLED_BALANCE');
        await api().delete(`/api/v1/groups/${groupId}`).set(alice.auth).expect(409);
    });

    it('edits with optimistic locking and permission checks', async () => {
        const body = {
            description: 'Hotel (2 nights)',
            amount: 36000,
            payers: [{ memberId: memberOf.alice, amount: 36000 }],
            splitType: 'EQUAL',
            participants: [{ memberId: memberOf.alice }, { memberId: memberOf.bob }, { memberId: memberOf.carol }]
        };
        await api().put(`/api/v1/groups/${groupId}/expenses/${hotelId}`).set(carol.auth).send({ ...body, version: 1 }).expect(403);
        await api().put(`/api/v1/groups/${groupId}/expenses/${hotelId}`).set(alice.auth).send({ ...body, version: 7 }).expect(409);
        const ok = await api().put(`/api/v1/groups/${groupId}/expenses/${hotelId}`).set(alice.auth).send({ ...body, version: 1 }).expect(200);
        expect(ok.body.version).toBe(2);
        expect(ok.body.shares.map((s: { amount: number }) => s.amount)).toEqual([12000, 12000, 12000]);
    });

    it('soft-deletes and restores', async () => {
        await api().delete(`/api/v1/groups/${groupId}/expenses/${hotelId}`).set(alice.auth).expect(200);
        let list = await api().get(`/api/v1/groups/${groupId}/expenses`).set(bob.auth).expect(200);
        expect(list.body.items.map((e: { description: string }) => e.description)).toEqual(['Scooters']);
        await api().post(`/api/v1/groups/${groupId}/expenses/${hotelId}/restore`).set(alice.auth).expect(200);
        list = await api().get(`/api/v1/groups/${groupId}/expenses?q=hotel`).set(bob.auth).expect(200);
        expect(list.body.items).toHaveLength(1);
    });

    it('supports comments, the activity feed and notifications', async () => {
        await api().post(`/api/v1/groups/${groupId}/expenses/${hotelId}/comments`).set(bob.auth).send({ body: 'Nice place!' }).expect(201);
        const comments = await api().get(`/api/v1/groups/${groupId}/expenses/${hotelId}/comments`).set(alice.auth).expect(200);
        expect(comments.body[0]).toMatchObject({ body: 'Nice place!', isMine: false });

        const feed = await api().get('/api/v1/activity?limit=50').set(alice.auth).expect(200);
        const types = feed.body.items.map((a: { type: string }) => a.type);
        expect(types).toEqual(expect.arrayContaining(['group.created', 'member.joined', 'expense.created', 'payment.created', 'payment.confirmed', 'expense.updated', 'expense.deleted', 'expense.restored', 'comment.created']));

        const notes = await api().get('/api/v1/notifications').set(bob.auth).expect(200);
        expect(notes.body.unread).toBeGreaterThan(0);
        expect(notes.body.items.some((n: { body: string }) => /confirmed your payment/.test(n.body))).toBe(true);
        await api().post('/api/v1/notifications/read').set(bob.auth).send({ ids: 'all' }).expect(200);
        expect((await api().get('/api/v1/notifications').set(bob.auth)).body.unread).toBe(0);

        const summary = await api().get('/api/v1/me/summary').set(carol.auth).expect(200);
        expect(summary.body.totals).toEqual({ owe: 12000, owed: 0 });
    });

    it('can switch to pairwise debts', async () => {
        await api().patch(`/api/v1/groups/${groupId}`).set(bob.auth).send({ simplifyDebts: false }).expect(403);
        await api().patch(`/api/v1/groups/${groupId}`).set(alice.auth).send({ simplifyDebts: false }).expect(200);
        const res = await api().get(`/api/v1/groups/${groupId}/balances`).set(alice.auth).expect(200);
        expect(res.body.simplifyDebts).toBe(false);
        const total = res.body.plan.reduce((s: number, t: { amount: number }) => s + t.amount, 0);
        expect(total).toBeGreaterThan(0);
    });
});

describe('groups list for the groups panel', () => {
    it('includes member faces and when the group was last active', async () => {
        const res = await api().get('/api/v1/me/summary').set(alice.auth).expect(200);
        const g = res.body.groups.find((x: { id: string }) => x.id === groupId);
        expect(g).toBeDefined();
        expect(g.membersPreview.length).toBe(Math.min(5, g.memberCount));
        expect(g.membersPreview.map((m: { name: string }) => m.name)).toContain('Alice');
        expect(g.membersPreview[0]).toEqual({ id: expect.any(String), name: expect.any(String), avatarUrl: null });
        // Expenses and payments were added above, so the group's latest activity is newer than its creation.
        expect(new Date(g.lastActivityAt).getTime()).toBeGreaterThan(new Date(g.createdAt).getTime());
    });
});

describe('group chat', () => {
    const messages = () => `/api/v1/groups/${groupId}/messages`;

    it('sends a message about an expense, live to the group, and counts it unread for others', async () => {
        const expense = (await api().get(`/api/v1/groups/${groupId}/expenses?limit=1`).set(alice.auth).expect(200)).body.items[0];
        const bobSocket = await connect(bob);
        try {
            const heard = waitFor<{ groupId: string; chatMessage: { id: string } }>(bobSocket, 'message:created');
            const sent = await api().post(messages()).set(alice.auth).send({ body: '  Who paid for this?  ', expenseId: expense.id }).expect(201);
            expect(sent.body).toMatchObject({
                body: 'Who paid for this?',
                author: { name: 'Alice' },
                expense: { id: expense.id, description: expense.description, deleted: false }
            });
            const event = await heard;
            expect(event.groupId).toBe(groupId);
            expect(event.chatMessage.id).toBe(sent.body.id);
        } finally {
            bobSocket.close();
        }

        expect((await api().get(`${messages()}/unread`).set(bob.auth).expect(200)).body.unread).toBe(1);
        expect((await api().get(`${messages()}/unread`).set(alice.auth).expect(200)).body.unread).toBe(0);
        const groups = await api().get('/api/v1/groups').set(bob.auth).expect(200);
        expect(groups.body.find((g: { id: string }) => g.id === groupId).chatUnread).toBe(1);

        await api().post(`${messages()}/read`).set(bob.auth).expect(200);
        expect((await api().get(`${messages()}/unread`).set(bob.auth).expect(200)).body.unread).toBe(0);
    });

    it('rejects empty messages, unknown expenses and outsiders', async () => {
        await api().post(messages()).set(alice.auth).send({ body: '   ' }).expect(400);
        await api().post(messages()).set(alice.auth).send({ body: 'hi', expenseId: 'not-an-expense' }).expect(404);
        await api().get(messages()).set(mallory.auth).expect(404);
        await api().post(messages()).set(mallory.auth).send({ body: 'let me in' }).expect(404);
    });

    it('pages older messages, newest first', async () => {
        for (const body of ['m1', 'm2', 'm3', 'm4', 'm5']) {
            await api().post(messages()).set(bob.auth).send({ body }).expect(201);
        }
        const first = await api().get(`${messages()}?limit=3`).set(carol.auth).expect(200);
        expect(first.body.items.map((m: { body: string }) => m.body)).toEqual(['m5', 'm4', 'm3']);
        expect(first.body.nextCursor).toBeTruthy();
        const second = await api().get(`${messages()}?limit=3&cursor=${first.body.nextCursor}`).set(carol.auth).expect(200);
        expect(second.body.items.map((m: { body: string }) => m.body)).toEqual(['m2', 'm1', 'Who paid for this?']);
        expect(second.body.nextCursor).toBeNull();
    });

    it('lets authors and admins delete messages, nobody else', async () => {
        const oops = (await api().post(messages()).set(bob.auth).send({ body: 'oops' }).expect(201)).body;
        await api().delete(`${messages()}/${oops.id}`).set(carol.auth).expect(403);
        await api().delete(`${messages()}/${oops.id}`).set(alice.auth).expect(200);
        await api().delete(`${messages()}/${oops.id}`).set(alice.auth).expect(404);

        const mine = (await api().post(messages()).set(carol.auth).send({ body: 'never mind' }).expect(201)).body;
        await api().delete(`${messages()}/${mine.id}`).set(carol.auth).expect(200);

        const list = await api().get(messages()).set(bob.auth).expect(200);
        expect(list.body.items.map((m: { body: string }) => m.body)).not.toEqual(expect.arrayContaining(['oops', 'never mind']));
    });
});
