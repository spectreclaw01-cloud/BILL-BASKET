# Contributing

Thank you for helping improve BILL BASKET.

This repository is public so others can inspect the code and suggest improvements. The default branch is owner-controlled: outside contributors cannot edit it directly. Accepted changes must arrive as pull requests and be reviewed before merge.

## Ways to contribute

- Open a structured issue for a reproducible bug.
- Start a Discussion for an open-ended idea or question.
- Open a pull request from your own fork for a concrete code change.
- Use the private Security Advisory flow for vulnerabilities.

Pull requests do not grant write access and do not modify the default branch until the owner approves and merges them.

## Privacy rules

Never add or upload:

- real receipt photos or household financial records
- names, email addresses, addresses, or other personal data
- passwords, API keys, tokens, cookies, or private URLs
- screenshots containing private household data
- data copied from the live Cloudflare D1 or R2 resources

Use synthetic or redacted examples only.

## Development checks

```sh
pnpm install --frozen-lockfile
pnpm exec tsc --noEmit
pnpm run lint
pnpm run build
pnpm audit --prod --audit-level=high
```

All checks must pass before a pull request is reviewed.

## Security

Do not open a public issue for an unfixed vulnerability. Follow [SECURITY.md](SECURITY.md).

## Licensing

This repository is published for viewing and suggestions. No permission is granted to redistribute, sublicense, or deploy the app unless the repository owner approves it separately. See [LICENSE](LICENSE).
