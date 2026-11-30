# BILL BASKET

BILL BASKET is a private household app for splitting receipts, tracking recurring bills, and sharing payment status across signed-in devices.

## Privacy model

- The GitHub repository is private.
- The hosted app is invite-only and uses ChatGPT sign-in.
- Household records are stored in Cloudflare D1.
- Receipt photos are stored in private Cloudflare R2.
- API routes reject unauthenticated requests and cross-origin writes.
- No household data, email addresses, passwords, API keys, or runtime credentials belong in this repository.
- Email-provider settings are stored locally on the device and are not copied into the shared household record.

## Stack

- Next.js/Vinext on Cloudflare Workers
- Cloudflare D1 for synchronized household state
- Cloudflare R2 for receipt images
- Local browser OCR using PaddleOCR/Tesseract models
- Installable PWA for iPhone, Android, and desktop browsers

## Local development

```sh
pnpm install
pnpm db:generate
pnpm dev
```

For loopback development, open `/signin-with-chatgpt?return_to=/` to use the local mock identity.

## Production

Publishing is handled through the Sites workflow. The hosting manifest declares the D1 `DB` and R2 `BUCKET` bindings. Apply migrations through the Sites deployment process.

## Security

See [SECURITY.md](SECURITY.md). Do not commit `.env` files, `.dev.vars`, credentials, tokens, household exports, or receipt photos.
