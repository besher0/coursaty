import { Module } from '@nestjs/common';
import { PrismaModule } from '@/prisma/prisma.module';
import { FinancialsModule } from '../financials/financials.module';
import { SystemSettingsModule } from '../system-settings/system-settings.module';
import { BundlesService } from './services/bundles.service';
import { AdminBundlesController } from './controllers/admin-bundles.controller';
import { BundlesController } from './controllers/bundles.controller';

@Module({
  imports: [PrismaModule, FinancialsModule, SystemSettingsModule],
  controllers: [AdminBundlesController, BundlesController],
  providers: [BundlesService],
})
export class BundlesModule {}
