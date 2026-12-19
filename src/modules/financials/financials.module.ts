import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { FinancialsService } from './services/financials.service';
import { CodeGroupsController } from './controllers/code-groups.controller';
import { CodesController } from './controllers/codes.controller';
import { SubscriptionsController } from './controllers/subscriptions.controller';
import { SubscriptionRequestsController } from './controllers/subscription-requests.controller';
import { UploadsModule } from '../uploads/uploads.module';
import { FirebaseModule } from '@/shared/firebase/firebase.module';
import { SystemSettingsModule } from '../system-settings/system-settings.module';
import { BundlePurchaseService } from './services/bundle-purchase.service';
import { BundleRequestsController } from './controllers/bundle-requests.controller';

@Module({
  imports: [PrismaModule, UploadsModule, FirebaseModule, SystemSettingsModule],
  providers: [FinancialsService, BundlePurchaseService],
  controllers: [CodeGroupsController, CodesController, SubscriptionsController, SubscriptionRequestsController, BundleRequestsController],
  exports: [FinancialsService, BundlePurchaseService],
})
export class FinancialsModule {}
