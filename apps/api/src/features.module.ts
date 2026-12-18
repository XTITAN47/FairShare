import { Module } from '@nestjs/common';
import { ActivityService } from './activity/activity.service';
import { BalancesService } from './balances/balances.service';
import { ChatController } from './chat/chat.controller';
import { ChatService } from './chat/chat.service';
import { ExpensesController } from './expenses/expenses.controller';
import { ExpensesService } from './expenses/expenses.service';
import { GroupsController, InvitesController } from './groups/groups.controller';
import { GroupsService } from './groups/groups.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { PaymentsController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { RealtimeGateway } from './realtime/realtime.gateway';
import { UsersController } from './users/users.controller';

/** The domain: groups, ledger, payments, chat, activity, notifications, realtime. */
@Module({
    controllers: [GroupsController, InvitesController, ExpensesController, PaymentsController, UsersController, NotificationsController, ChatController],
    providers: [
        RealtimeGateway,
        ActivityService,
        NotificationsService,
        BalancesService,
        GroupsService,
        ExpensesService,
        PaymentsService,
        ChatService
    ],
    exports: [GroupsService, NotificationsService, RealtimeGateway]
})
export class FeaturesModule {}
