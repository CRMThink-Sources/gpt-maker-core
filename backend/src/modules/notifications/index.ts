// API pública do módulo: outros módulos só importam daqui.
export { MESSAGES } from './messages';
export { NotificationService, type NotificationType } from './notification.service';
export { NotificationsModule } from './notifications.module';
export { AutomaticNotificationsService } from './automatic-notifications.service';
export {
  NotificationRuleRepository,
  type NotificationRuleRow,
} from './notification-rule.repository';
