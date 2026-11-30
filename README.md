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

## Contributing

- Use [Issues](https://github.com/spectreclaw01-cloud/BILL-BASKET/issues) for reproducible bugs.
- Use [Discussions](https://github.com/spectreclaw01-cloud/BILL-BASKET/discussions) for suggestions and questions.
- Open pull requests from forks; only the repository owner can merge into `main`.
- Never post receipts, personal data, credentials, or private URLs.
- Report vulnerabilities privately through [SECURITY.md](SECURITY.md).

## License

The source is public for viewing and suggestions, not an unrestricted redistribution license. See [LICENSE](LICENSE).
