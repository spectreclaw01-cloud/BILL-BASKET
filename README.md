# BILL BASKET

> Public source for viewing and suggestions. The live household app remains private, invite-only, and requires ChatGPT sign-in.

BILL BASKET is a private household app for splitting receipts, tracking recurring bills, and sharing payment status across signed-in devices.

- System-aware light and dark appearance with an iOS-style theme control

## Privacy model

- The GitHub repository is public for inspection and suggestions. The live application remains private and invite-only.
- The hosted app is invite-only and uses ChatGPT sign-in.
- Household records are stored in Cloudflare D1.
- Receipt photos are stored in private Cloudflare R2.
- API routes reject unauthenticated requests and cross-origin writes.
- No household data, email addresses, passwords, API keys, or runtime credentials belong in this repository.
- Gmail access uses the narrow `gmail.send` OAuth scope. Bill Basket cannot read the connected inbox.
- The Gmail refresh token is encrypted at rest in D1; Gmail passwords and OAuth secrets never enter browser storage or the repository.
- Reminder delivery is restricted to email addresses saved in the household workspace and rate-limited.

## Stack

- Next.js/Vinext on Cloudflare Workers
- Cloudflare D1 for synchronized household state
- Cloudflare R2 for receipt images
- Local browser OCR using PaddleOCR/Tesseract models
- Installable PWA for iPhone, Android, and desktop browsers
- Server-side Gmail delivery with an hourly Cloudflare trigger and idempotent GitHub Actions fallback

## Local development

```sh
pnpm install
pnpm db:generate
pnpm dev
```

For loopback development, open `/signin-with-chatgpt?return_to=/` to use the local mock identity.

## Production

Publishing is handled through the Sites workflow. The hosting manifest declares the D1 `DB` and R2 `BUCKET` bindings. Apply migrations through the Sites deployment process.

### One-time Gmail administrator setup

After this setup, a household member only taps **Connect Gmail**, chooses an account, and approves send-only access once.

1. In Google Cloud, enable the Gmail API and create a Web application OAuth client.
2. Add the exact production callback URL: `https://YOUR_APP_ORIGIN/api/gmail/callback`.
3. Request only `openid`, `email`, and `https://www.googleapis.com/auth/gmail.send` on the OAuth consent screen.
4. Configure these hosted secrets/variables without committing their values:

   - `GOOGLE_OAUTH_CLIENT_ID`
   - `GOOGLE_OAUTH_CLIENT_SECRET`
   - `GMAIL_TOKEN_ENCRYPTION_KEY` (random 32+ byte secret)
   - `OAUTH_STATE_SECRET` (a different random 32+ byte secret)
   - `REMINDER_CRON_SECRET` (a third random 32+ byte secret)
   - `BILL_BASKET_APP_URL` (the HTTPS production origin)

5. Apply the D1 migrations and deploy. The worker checks due reminders hourly in `America/Los_Angeles`. Its delivery claim prevents routine concurrent duplicates; an unusually ambiguous Gmail acceptance or network failure can still be retried, so the delivery log remains the source of truth.

Google classifies `gmail.send` as a sensitive scope. An External consent app left in **Testing** issues refresh tokens that normally expire after seven days; publish the consent app to production and complete any Google verification it requests for durable automatic delivery.

The optional GitHub Actions fallback requires repository variable `BILL_BASKET_REMINDER_URL` and repository secret `REMINDER_CRON_SECRET`. The URL must be the bare HTTPS origin of the deployed `*.chatgpt.site` app. It calls the same claimed-delivery scheduler every six hours and skips reminders already recorded as sent.

## Security

See [SECURITY.md](SECURITY.md). Do not commit `.env` files, `.dev.vars`, credentials, tokens, household exports, or receipt photos.

## Contributing

- Use [Issues](https://github.com/spectreclaw01-cloud/BILL-BASKET/issues) for reproducible bugs.
- Use [Discussions](https://github.com/spectreclaw01-cloud/BILL-BASKET/discussions) for suggestions and questions.
- Open pull requests from forks; only the repository owner can merge into `main`.
- Never post receipts, personal data, credentials, or private URLs.
- Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

## License

The source is public for viewing and suggestions, not an unrestricted redistribution license. See [LICENSE](LICENSE).
