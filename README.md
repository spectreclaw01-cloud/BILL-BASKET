# BILL BASKET

> Public source for viewing and suggestions. Household records are private and shared by invitation.

BILL BASKET is a private household app for splitting receipts, tracking recurring bills, and sharing payment status across signed-in devices.

- System-aware light and dark appearance with an iOS-style theme control

## Privacy model

- The GitHub repository is public for inspection and suggestions. The live application remains private and invite-only.
- The public entry screen uses Google sign-in. The household requires membership, checked for every protected request.
- Household records are stored in Cloudflare D1.
- Each authenticated account is linked server-side to one non-House basket; its verified sign-in email is the authoritative reminder address.
- Receipt photos are stored in private Cloudflare R2.
- API routes reject unauthenticated requests and cross-origin writes.
- No household data, email addresses, passwords, API keys, or runtime credentials belong in this repository.
- Gmail access uses the narrow `gmail.send` OAuth scope. Bill Basket cannot read the connected inbox.
- The Gmail refresh token is encrypted at rest in D1; Gmail passwords and OAuth secrets never enter browser storage or the repository.
- Household members cannot type or replace another member's account email. Reminder delivery is restricted to server-canonical member emails and rate-limited.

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

### Household invitations

Create a Google OAuth web client for sign-in and register `https://YOUR_APP_ORIGIN/api/auth/google/callback`. Set `GOOGLE_SIGNIN_CLIENT_ID`, `GOOGLE_SIGNIN_CLIENT_SECRET`, and `BILL_BASKET_APP_URL` in hosting. This client requests `openid email` and uses independent credentials from the Gmail reminder sender. For an existing workspace, set `BILL_BASKET_OWNER_EMAIL` to its owner’s Google email before their first sign-in. Bill Basket pins ownership to that account’s Google ID.

A new user can sign in with Google and choose **Create household** to start with an empty workspace. Each account has one active household. An invited user chooses **Join an existing household** and enters their code.

Under **People & baskets**, the household owner can create a code or email an invitation for a saved, unlinked personal basket. Email invitations use the household’s connected Gmail sender and include a join link and code. The invitee signs in with the Google email the owner entered. The code expires after 48 hours. Creating another code for the same basket replaces the previous code.

The invitee opens the Site, signs in with that Gmail or Google Workspace account, and enters the code once. The server saves the link from that Google account ID to the basket. Receipt splits and payment history keep their existing basket IDs. House is shared and cannot be claimed or invited. Workspace pages and data APIs require a linked account or the configured owner.

The host's audience policy must allow anonymous visitors to reach the Google sign-in screen. Verify the application membership checks with test accounts before switching the production audience. The local development mock sign-in is treated as the owner only in the Vite development server.

### One-time Gmail administrator setup

After this setup, one household member taps **Connect Gmail**, chooses the household sender account, and approves send-only access once. Reminder recipients are populated separately from each invited person's authenticated Bill Basket sign-in.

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
