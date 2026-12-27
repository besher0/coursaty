import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Post } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { timingSafeEqual } from 'crypto';
import { PasswordResetService, TelegramUpdate } from './password-reset.service';
import { TelegramBotClient } from './telegram-bot.client';
import { CompleteResetDto, VerifyResetCodeDto } from './dtos/password-reset.dto';

@ApiTags('auth')
@Controller('auth/password-reset')
export class PasswordResetController {
  constructor(
    private readonly resets: PasswordResetService,
    private readonly bot: TelegramBotClient,
  ) {}

  @Get('telegram')
  @ApiOperation({ summary: 'Whether the Telegram reset bot is on, and its link' })
  @ApiOkResponse({ description: '{ enabled, botUsername, botUrl }' })
  info() {
    return this.resets.info();
  }

  @Post('verify')
  @HttpCode(200)
  @ApiOperation({ summary: 'Check the code from the Telegram bot; returns a reset token' })
  verify(@Body() dto: VerifyResetCodeDto) {
    return this.resets.verifyCode(dto.phone, dto.code);
  }

  @Post('complete')
  @HttpCode(200)
  @ApiOperation({ summary: 'Set the new password with the reset token' })
  complete(@Body() dto: CompleteResetDto) {
    return this.resets.completeReset(dto.resetToken, dto.newPassword, dto.confirmNewPassword);
  }

  /** Telegram posts bot updates here when TELEGRAM_RESET_WEBHOOK_URL is set. */
  @Post('telegram/webhook')
  @HttpCode(200)
  async webhook(
    @Headers('x-telegram-bot-api-secret-token') secret: string | undefined,
    @Body() update: TelegramUpdate,
  ) {
    const expected = this.bot.webhookSecret;
    const given = Buffer.from(String(secret ?? ''));
    const wanted = Buffer.from(String(expected ?? ''));
    if (!expected || given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      throw new ForbiddenException();
    }
    await this.resets.safeHandle(update);
    return { ok: true };
  }
}
