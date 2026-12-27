import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { TelegramBotClient } from './telegram-bot.client';
import { PasswordResetService, TelegramUpdate } from './password-reset.service';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Starts the password-reset bot when TELEGRAM_RESET_BOT_TOKEN is set:
 * - with TELEGRAM_RESET_WEBHOOK_URL, Telegram posts updates to the webhook
 *   route (PasswordResetController.webhook), checked by a secret header;
 * - without it, the server asks Telegram for updates (long polling), which
 *   needs no public URL. Only one running server may poll the same bot.
 * Startup never waits for Telegram: the bot comes up in the background.
 */
@Injectable()
export class TelegramBotRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(TelegramBotRunner.name);
  private stopped = false;

  constructor(
    private readonly bot: TelegramBotClient,
    private readonly resets: PasswordResetService,
  ) {}

  onApplicationBootstrap() {
    if (!this.bot.token) {
      this.logger.log('Password reset bot is off (TELEGRAM_RESET_BOT_TOKEN is not set)');
      return;
    }
    void this.start();
  }

  onApplicationShutdown() {
    this.stopped = true;
  }

  private async start() {
    let delay = 5000;
    while (!this.stopped) {
      try {
        const me = await this.bot.call<{ username?: string }>('getMe');
        if (!me?.username) throw new Error('getMe returned no username');
        const webhookUrl = this.bot.webhookUrl;
        if (webhookUrl) {
          await this.bot.call('setWebhook', {
            url: webhookUrl,
            secret_token: this.bot.webhookSecret,
            allowed_updates: ['message'],
          });
        } else {
          await this.bot.call('deleteWebhook', { drop_pending_updates: false });
        }
        this.resets.botUsername = me.username;
        this.logger.log(
          `Password reset bot @${me.username} is on (${webhookUrl ? 'webhook' : 'polling'})`,
        );
        if (!webhookUrl) await this.poll();
        return;
      } catch (err: any) {
        this.logger.warn(`Password reset bot could not start: ${err?.message ?? err}`);
        await wait(delay);
        delay = Math.min(delay * 2, 5 * 60 * 1000);
      }
    }
  }

  private async poll() {
    let offset = 0;
    while (!this.stopped) {
      try {
        const updates = await this.bot.call<TelegramUpdate[]>(
          'getUpdates',
          { offset, timeout: 30, allowed_updates: ['message'] },
          40000,
        );
        for (const update of updates ?? []) {
          if (typeof update.update_id === 'number') offset = update.update_id + 1;
          await this.resets.safeHandle(update);
        }
      } catch (err: any) {
        // 409: another server polls the same bot, or a webhook was set.
        this.logger.warn(`Password reset bot polling: ${err?.message ?? err}`);
        await wait(err?.status === 409 ? 30000 : 5000);
      }
    }
  }
}
