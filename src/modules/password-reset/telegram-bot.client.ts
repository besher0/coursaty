import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { createHmac } from 'crypto';

export type TelegramReplyMarkup =
  | {
      keyboard: { text: string; request_contact?: boolean }[][];
      resize_keyboard?: boolean;
      one_time_keyboard?: boolean;
      is_persistent?: boolean;
    }
  | { remove_keyboard: true }
  | {
      // copy_text (Bot API 7.11): a tap copies `text` to the clipboard.
      inline_keyboard: { text: string; copy_text: { text: string } }[][];
    };

/**
 * The few Bot API calls the password-reset bot needs. The token comes from
 * TELEGRAM_RESET_BOT_TOKEN and is never logged: request URLs contain it, so
 * errors are reduced to Telegram's own description.
 */
@Injectable()
export class TelegramBotClient {
  private readonly logger = new Logger(TelegramBotClient.name);

  constructor(private readonly config: ConfigService) {}

  get token(): string | null {
    const token = this.config.get<string>('TELEGRAM_RESET_BOT_TOKEN')?.trim();
    return token ? token : null;
  }

  /** Public https URL of the webhook route; unset = long polling. */
  get webhookUrl(): string | null {
    const url = this.config.get<string>('TELEGRAM_RESET_WEBHOOK_URL')?.trim();
    return url ? url : null;
  }

  /** Secret Telegram sends back in a header on every webhook call. */
  get webhookSecret(): string | null {
    const token = this.token;
    if (!token) return null;
    return createHmac('sha256', token).update('coursaty-password-reset-webhook').digest('hex');
  }

  async call<T>(method: string, body: Record<string, unknown> = {}, timeoutMs = 15000): Promise<T> {
    const token = this.token;
    if (!token) throw new Error('Telegram bot is not configured');
    try {
      const res = await axios.post(`https://api.telegram.org/bot${token}/${method}`, body, {
        timeout: timeoutMs,
      });
      if (!res.data?.ok) throw new Error(res.data?.description ?? 'Telegram error');
      return res.data.result as T;
    } catch (err: any) {
      const description =
        err?.response?.data?.description ?? err?.code ?? err?.message ?? 'unknown error';
      const status = err?.response?.status;
      const error = new Error(`Telegram ${method} failed: ${description}`);
      (error as any).status = status;
      throw error;
    }
  }

  /** Sends a message; false when Telegram refused it (already logged). */
  async sendMessage(
    chatId: string | number,
    text: string,
    replyMarkup?: TelegramReplyMarkup,
  ): Promise<boolean> {
    try {
      await this.call('sendMessage', {
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return true;
    } catch (err: any) {
      this.logger.warn(err?.message ?? 'Telegram sendMessage failed');
      return false;
    }
  }
}
