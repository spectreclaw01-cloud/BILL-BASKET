# Security

## Reporting a vulnerability

Do not disclose an unfixed vulnerability in a public issue, discussion, pull request, comment, or screenshot.

Use GitHub's private vulnerability reporting:

https://github.com/spectreclaw01-cloud/BILL-BASKET/security/advisories/new

Include the affected route or component, impact, reproduction steps with synthetic data, and suggested remediation if available.

## Access boundary

The GitHub repository is public for transparency and suggestions. The hosted household Site remains invite-only and requires ChatGPT sign-in. Public repository access does not grant access to the Site, Cloudflare D1, Cloudflare R2, household records, email settings, or receipt images.

## Repository rules

- Never commit credentials or environment files.
- Never commit real receipts, household names, email addresses, or financial exports.
- Keep dependencies patched and review Dependabot and CodeQL alerts.
- Pull requests must pass CI and security checks before merge.
- Only the repository owner may merge changes to `main`.
