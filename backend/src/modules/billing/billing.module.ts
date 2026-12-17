import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications';
import { BalanceReader } from './balance.reader';
import { CreditAlerts } from './credit-alerts';
import { CreditCycleService } from './credit-cycle.service';
import { CreditStatementService } from './credit-statement.service';
import { HandoffNoteUsage } from './handoff-note-usage';
import { LedgerService } from './ledger.service';
import { UsageDebitConsumer } from './usage-debit.consumer';

@Module({
  imports: [NotificationsModule],
  providers: [
    CreditAlerts,
    BalanceReader,
    CreditCycleService,
    CreditStatementService,
    LedgerService,
    UsageDebitConsumer,
    HandoffNoteUsage,
  ],
  exports: [
    HandoffNoteUsage,
    BalanceReader,
    CreditAlerts,
    CreditCycleService,
    CreditStatementService,
    LedgerService,
  ],
})
export class BillingModule {}
