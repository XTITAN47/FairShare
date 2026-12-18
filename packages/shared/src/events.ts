/** Realtime events the API sends. Clients never emit domain events. */
export const SERVER_EVENTS = {
    groupUpdated: 'group:updated',
    groupDeleted: 'group:deleted',
    memberJoined: 'member:joined',
    memberLeft: 'member:left',
    expenseCreated: 'expense:created',
    expenseUpdated: 'expense:updated',
    expenseDeleted: 'expense:deleted',
    paymentCreated: 'payment:created',
    paymentUpdated: 'payment:updated',
    messageCreated: 'message:created',
    messageDeleted: 'message:deleted',
    inviteReceived: 'invite:received',
    notification: 'notification'
} as const;

export type ServerEventName = (typeof SERVER_EVENTS)[keyof typeof SERVER_EVENTS];

export interface ServerEventPayload {
    groupId?: string;
    actorUserId?: string;
    entityId?: string;
    message?: string;
}
