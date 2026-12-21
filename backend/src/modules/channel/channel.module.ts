import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents';
import { BillingModule } from '../billing';
import { BitrixModule } from '../bitrix';
import { EngineModule } from '../engine';
import { GptMakerModule } from '../gptmaker';
import { TenancyModule } from '../tenancy';
import { BotEventsController } from './bot-events.controller';
import { BotEventsService } from './bot-events.service';
import { ChannelActivationController } from './channel-activation.controller';
import { ChannelActivationService } from './channel-activation.service';
import { ChannelAgents } from './channel-agents';
import { ChatbotSync } from './chatbot-sync';
import { ChatMedia } from './chat-media';
import { ChatbotService } from './chatbot.service';
import { ConversationService } from './conversation.service';
import { HandoffNotePublisher } from './handoff-note.publisher';
import { HandoffNoteSender } from './handoff-note.sender';
import { HandoffEvents } from './handoff-events';
import { HandoffNotes } from './handoff-notes';
import { HumanAttendance } from './human-attendance';
import { DialogSession } from './dialog-session';
import { InactivityClock } from './inactivity-clock';
import { InactivityJob } from './inactivity.job';
import { InactivityRepository } from './inactivity.repository';
import { InactivityService } from './inactivity.service';
import { HumanHandoff } from './human-handoff';
import { InboundConsumer } from './inbound.consumer';
import { InboundBatcher } from './inbound-batcher';
import { InboundGate } from './inbound-gate';
import { InboundRetry } from './inbound-retry';
import { DeliveryFailureHandler } from './delivery-failure.handler';
import { NoCreditHandler } from './no-credit.handler';
import { OutOfHoursHandler } from './out-of-hours.handler';
import { PendingHandoffs } from './pending-handoff';
import { ReplyPublisher } from './reply-publisher';
import { TransferConsumer } from './transfer.consumer';

/** Canal chatbot do Bitrix (spec bitrix-chatbot-channel). */
@Module({
  imports: [AgentsModule, BillingModule, BitrixModule, EngineModule, GptMakerModule, TenancyModule],
  controllers: [BotEventsController, ChannelActivationController],
  providers: [
    ChannelActivationService,
    ChannelAgents,
    ChatbotService,
    ChatbotSync,
    BotEventsService,
    ChatMedia,
    ConversationService,
    DeliveryFailureHandler,
    HumanAttendance,
    HumanHandoff,
    HandoffEvents,
    HandoffNotes,
    HandoffNoteSender,
    HandoffNotePublisher,
    DialogSession,
    InactivityClock,
    InactivityJob,
    InactivityRepository,
    InactivityService,
    InboundGate,
    InboundBatcher,
    InboundConsumer,
    InboundRetry,
    NoCreditHandler,
    OutOfHoursHandler,
    PendingHandoffs,
    ReplyPublisher,
    TransferConsumer,
  ],
  exports: [ChatbotService, InboundRetry, PendingHandoffs],
})
export class ChannelModule {}
