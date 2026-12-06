import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents';
import { GptMakerModule } from '../gptmaker';
import { KnowledgeModule } from '../knowledge';
import { TenancyModule } from '../tenancy';
import { TrainingCallbackController } from './training-callback.controller';
import { TrainingImageController } from './training-image.controller';
import { TrainingExpiryJob } from './training-expiry.job';
import { TrainingImageService } from './training-image.service';
import { TrainingService } from './training.service';
import { TrainingTransferService } from './training-transfer.service';
import { TrainingSyncService } from './training-sync.service';
import { TrainingsController } from './trainings.controller';

@Module({
  imports: [TenancyModule, AgentsModule, GptMakerModule, KnowledgeModule],
  controllers: [TrainingsController, TrainingCallbackController, TrainingImageController],
  providers: [
    TrainingService,
    TrainingImageService,
    TrainingSyncService,
    TrainingTransferService,
    TrainingExpiryJob,
  ],
  exports: [TrainingService, TrainingImageService, TrainingSyncService],
})
export class TrainingModule {}
