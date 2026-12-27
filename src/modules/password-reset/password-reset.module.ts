import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from '@/prisma/prisma.module';
import { PasswordResetController } from './password-reset.controller';
import { PasswordResetService } from './password-reset.service';
import { TelegramBotClient } from './telegram-bot.client';
import { TelegramBotRunner } from './telegram-bot.runner';

/** Forgotten password through Coursaty's Telegram bot (free of charge). */
@Module({
  imports: [PrismaModule, ConfigModule],
  controllers: [PasswordResetController],
  providers: [PasswordResetService, TelegramBotClient, TelegramBotRunner],
})
export class PasswordResetModule {}
