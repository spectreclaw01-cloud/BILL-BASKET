declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    GOOGLE_OAUTH_CLIENT_ID?: string;
    GOOGLE_OAUTH_CLIENT_SECRET?: string;
    GMAIL_TOKEN_ENCRYPTION_KEY?: string;
    OAUTH_STATE_SECRET?: string;
    REMINDER_CRON_SECRET?: string;
    BILL_BASKET_APP_URL?: string;
  }
}
