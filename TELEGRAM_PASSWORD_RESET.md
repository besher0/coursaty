# Forgotten password through the Telegram bot

Free of charge: no SMS. The student (or teacher) proves they own the account's phone number
by sharing it from their own Telegram account.

## Flow

1. App: «نسيت كلمة المرور؟» on the sign-in screen → «فتح بوت كورساتي» (`GET /v2/auth/password-reset/telegram`
   gives the bot link; the page shows "not available" when the bot is off).
2. Bot: the user taps «📱 مشاركة رقمي». Telegram sends the number of the sender's own account
   (`contact.user_id === from.id`; a forwarded contact is refused).
3. If an account has that number (`963 9…` → `09…`), the bot sends a 6-digit code, valid 10 minutes.
   The instructions come first, then the code alone in its own message with a «📋 نسخ الرمز»
   button (`copy_text`, Bot API 7.11); if Telegram refuses the button the code is sent without it.
   The app fills a copied code by itself on return (Android, Windows) or with «لصق الرمز».
4. App: phone + code → `POST /v2/auth/password-reset/verify` → `resetToken` (15 minutes).
5. App: new password → `POST /v2/auth/password-reset/complete`. Every session issued before
   it stops working (`User.passwordResetAt`, checked in `JwtStrategy`), and the bot tells the
   owner the password changed. Their requests get a 401 with `code: AUTH_SESSION_ENDED` (a
   student's device reset: `AUTH_SESSION_DEVICE_MISMATCH`), on which the apps sign out — phone
   or Windows, open (next request, or `GET /v2/auth/session`, asked on coming back and every
   3 minutes) or closed (at the next start).

Limits: 5 wrong entries per code, only the newest code works, 1 code per minute, 5 codes per hour
per account and per Telegram user. Admin accounts are never reset this way. Only HMAC hashes of codes
and tokens are stored (`PasswordResetCode`). The student's device binding is not changed.

Code: `src/modules/password-reset/`. Migration: `20261227120000_telegram_password_reset`.

## Setting up the bot (once)

1. In Telegram, open **@BotFather** → `/newbot` → a name (e.g. «كورساتي») and a username
   ending in `bot` (e.g. `CoursatyBot`). BotFather answers with the **token**. It is a secret:
   don't send it in a chat or put it in git.
2. Optional, in BotFather: `/setdescription`, `/setabouttext`, `/setuserpic` (the logo),
   and `/setcommands` → `start - إعادة تعيين كلمة المرور`.
3. On the server, add to `.env`:
   ```
   TELEGRAM_RESET_BOT_TOKEN=<the token>
   ```
   Optional: `TELEGRAM_RESET_WEBHOOK_URL=https://<domain>/v2/auth/password-reset/telegram/webhook`
   (Telegram then posts to the server; it needs HTTPS). Without it the server polls Telegram itself,
   which needs nothing else but works only while a single API container runs.
4. Deploy, run the migration (`npx prisma migrate deploy`), restart the container.
   The log shows `Password reset bot @<username> is on (polling|webhook)`.
5. Check: `GET /v2/auth/password-reset/telegram` → `"enabled": true`.

To turn the feature off, remove the token and restart: the app then says it is unavailable.
