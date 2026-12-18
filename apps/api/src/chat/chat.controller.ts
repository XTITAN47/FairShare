import { Body, Controller, Delete, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { listMessagesQuerySchema, sendMessageSchema, type SendMessageInput } from '@fairshare/shared';
import type { z } from 'zod';
import { CurrentUser, type AuthUser } from '../common/current-user';
import { ZodPipe } from '../common/zod.pipe';
import { ChatService } from './chat.service';

@Controller('groups/:groupId/messages')
export class ChatController {
    constructor(private readonly chat: ChatService) {}

    @Get()
    list(
        @CurrentUser() user: AuthUser,
        @Param('groupId') groupId: string,
        @Query(new ZodPipe(listMessagesQuerySchema)) q: z.infer<typeof listMessagesQuerySchema>
    ) {
        return this.chat.list(groupId, user.id, q);
    }

    @Post()
    send(@CurrentUser() user: AuthUser, @Param('groupId') groupId: string, @Body(new ZodPipe(sendMessageSchema)) body: SendMessageInput) {
        return this.chat.send(groupId, user.id, body);
    }

    @Get('unread')
    unread(@CurrentUser() user: AuthUser, @Param('groupId') groupId: string) {
        return this.chat.unread(groupId, user.id);
    }

    @Post('read')
    @HttpCode(200)
    markRead(@CurrentUser() user: AuthUser, @Param('groupId') groupId: string) {
        return this.chat.markRead(groupId, user.id);
    }

    @Delete(':messageId')
    remove(@CurrentUser() user: AuthUser, @Param('groupId') groupId: string, @Param('messageId') messageId: string) {
        return this.chat.remove(groupId, user.id, messageId);
    }
}
