import { z } from 'zod';

export const CHAT_MESSAGE_MAX = 2000;

export const sendMessageSchema = z.object({
    body: z.string().trim().min(1).max(CHAT_MESSAGE_MAX),
    /** Optional expense the message is about. */
    expenseId: z.string().min(1).max(64).optional()
});

export const listMessagesQuerySchema = z.object({
    /** Id of the oldest message already loaded; returns messages before it. */
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(40)
});

export type SendMessageInput = z.infer<typeof sendMessageSchema>;
