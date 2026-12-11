import { Module } from '@nestjs/common';
import { BitrixModule } from '../bitrix';
import { TenancyModule } from '../tenancy';
import { AutomaticNotificationsJob } from './automatic-notifications.job';
import { AutomaticNotificationsService } from './automatic-notifications.service';
import { NotificationRecipientsController } from './notification-recipients.controller';
import { NotificationRuleRepository } from './notification-rule.repository';
import { NotificationService } from './notification.service';

@Module({
  imports: [BitrixModule, TenancyModule],
  controllers: [NotificationRecipientsController],
  providers: [
    NotificationService,
    NotificationRuleRepository,
    AutomaticNotificationsService,
    AutomaticNotificationsJob,
  ],
  exports: [NotificationService, NotificationRuleRepository, AutomaticNotificationsService],
})
export class NotificationsModule {}
