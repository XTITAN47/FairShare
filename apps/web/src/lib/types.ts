/** Response shapes of the v2 API (apps/api). */

export type Role = 'OWNER' | 'ADMIN' | 'MEMBER';

export interface GroupSummary {
    id: string;
    name: string;
    description: string | null;
    currency: string;
    simplifyDebts: boolean;
    archived: boolean;
    createdAt: string;
    updatedAt: string;
    memberCount: number;
    expenseCount: number;
    totalSpent: number;
    myMemberId: string;
    myRole: Role;
    myBalance: number;
    /** Last expense, payment or membership change. Optional: older cached data lacks it. */
    lastActivityAt?: string;
    /** Up to five active members, for the group card. */
    membersPreview?: { id: string; name: string; avatarUrl: string | null }[];
    /** Chat messages from others since you last opened the group chat. */
    chatUnread?: number;
}

export interface Member {
    id: string;
    userId: string | null;
    name: string;
    avatarUrl: string | null;
    upiId: string | null;
    paymentQrUrl: string | null;
    role: Role;
    isPlaceholder: boolean;
    leftAt: string | null;
    balance: number;
}

export interface GroupDetail {
    id: string;
    name: string;
    description: string | null;
    currency: string;
    simplifyDebts: boolean;
    archived: boolean;
    createdAt: string;
    inviteToken: string | null;
    me: { memberId: string; role: Role };
    members: Member[];
}

export interface Expense {
    id: string;
    groupId: string;
    description: string;
    amount: number;
    currency: string;
    category: string;
    splitType: 'EQUAL' | 'EXACT' | 'PERCENT' | 'SHARES';
    date: string;
    notes: string | null;
    receiptUrl: string | null;
    createdByUserId: string | null;
    version: number;
    deletedAt: string | null;
    createdAt: string;
    updatedAt: string;
    payers: { memberId: string; amount: number }[];
    shares: { memberId: string; amount: number; splitValue: number | null }[];
    commentCount: number;
}

export interface Page<T> {
    items: T[];
    nextCursor: string | null;
}

export interface Payment {
    id: string;
    groupId: string;
    amount: number;
    currency: string;
    method: 'CASH' | 'UPI' | 'BANK' | 'OTHER';
    note: string | null;
    status: 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'CANCELLED';
    createdAt: string;
    respondedAt: string | null;
    from: { memberId: string; name: string };
    to: { memberId: string; name: string };
    canRespond: boolean;
    canCancel: boolean;
}

export interface BalanceSummary {
    simplifyDebts: boolean;
    currency: string;
    myMemberId: string;
    balances: { memberId: string; amount: number }[];
    plan: { fromMemberId: string; toMemberId: string; amount: number }[];
    pending: Payment[];
}

export interface Activity {
    id: string;
    groupId: string;
    groupName: string;
    type: string;
    entityId: string | null;
    actor: { id: string; name: string } | null;
    isMine: boolean;
    data: Record<string, unknown> | null;
    createdAt: string;
}

export interface Invite {
    id: string;
    groupId: string;
    groupName: string;
    invitedBy: string;
    createdAt: string;
    placeholders: { id: string; name: string }[];
}

export interface Notification {
    id: string;
    type: string;
    title: string;
    body: string;
    data: Record<string, unknown> | null;
    readAt: string | null;
    createdAt: string;
}

export interface HomeSummary {
    totals: { owe: number; owed: number };
    groups: GroupSummary[];
    invites: Invite[];
    recentActivity: Activity[];
}

export interface Comment {
    id: string;
    body: string;
    createdAt: string;
    author: { id: string; name: string } | null;
    isMine: boolean;
}

export interface ChatMessage {
    id: string;
    groupId: string;
    body: string;
    createdAt: string;
    /** Null once the author deleted their account. */
    author: { id: string; name: string; avatarUrl: string | null } | null;
    /** The expense this message is about, if any. */
    expense: { id: string; description: string; amount: number; currency: string; deleted: boolean } | null;
    /** Client only: sent but not confirmed by the server yet. */
    pending?: boolean;
}

export interface SessionInfo {
    id: string;
    userAgent: string | null;
    ip: string | null;
    createdAt: string;
    lastUsedAt: string;
    current: boolean;
}

export interface JoinPreview {
    groupId: string;
    groupName: string;
    memberCount: number;
    alreadyMember: boolean;
    placeholders: { id: string; name: string }[];
}
