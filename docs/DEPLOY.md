# Release Cappy’s Electrical

The existing full-stack Worker is `cappys-api` on `cappys.blackholecapital.xyz`. It serves the dashboard, API and provider callbacks. D1 is `cappys-db`, R2 is `cappys-media` and the queue is `cappys-jobs`. The prior deployed version observed during development was `94335c1b-1824-4757-bc82-10968be0d923`.

## Owner sign-in

Create a self-hosted Cloudflare Access application for the shop hostname. Use a policy allowing only the email identities the owner names for this business. Configure more-specific bypass paths for `/twilio/*`, `/payments/*` and `/api/health`. Twilio and Stripe validate their signatures inside the Worker. The Worker disables the alternate workers.dev and preview URLs.

Copy the application AUD and the team issuer URL from that Access application. The deployment config accepts a team issuer like `https://your-team.cloudflareaccess.com`. The Worker checks the token signature, issuer, audience, expiry and user identity before accessing private records. Configure an identity provider or one-time PIN on the Access application so Cappy can sign in from his phone.

## Deploy the merged source

Use the existing authenticated Black Hole workspace and Node 22.12 or later. Set `CAPPYS_ACCESS_ISSUER` and `CAPPYS_ACCESS_AUD` in the shell first. Optionally set `CAPPYS_EILA_RUNTIME_URL` to the approved HTTPS office assistant runtime. Run from the Cappy’s checkout on the release host.

```bash
git switch main
git pull --ff-only origin main
bash scripts/bootstrap-blackhole.sh
```

The bootstrap installs the locked dependencies, runs checks, resolves the live resources, applies D1 migrations and deploys the Worker and assets. It restores the tracked configuration afterward. Migration 0003 is additive and preserves customer IDs. Before the first production import, retain the original export and confirm the shop database’s recovery point.

After deployment, verify one allowed sign-in on a phone, sign-out, the private customer route’s anonymous denial and the public health response. Open a known customer from the directory. One-time invoices, cash/check recording and manual schedules work independently of a card provider.

## Connect card payments

Use Cappy’s own Stripe merchant account. Provision `CAPPYS_STRIPE_SECRET_KEY` and `CAPPYS_STRIPE_WEBHOOK_SECRET` as encrypted Worker secrets through the authenticated Cloudflare account. Supply secret values only through the secret prompts or the dashboard. The shared checkout Worker observed during this release exposes catalog checkout routes and does not implement Cappy’s earlier recurring setup adapter.

In that merchant account, register `https://cappys.blackholecapital.xyz/payments/stripe` for these events using the webhook API version matching the locked Stripe SDK (`2026-08-26.dahlia`).

- `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`
- `customer.subscription.updated` and `customer.subscription.deleted`
- `invoice.paid`

Settings reports whether the credential bindings are configured. A signed paid receipt provides settlement evidence. An old authorization with an unknown outcome should be reconciled in Stripe before starting another one.

## Route the business phone

Verify that the number and the existing Twilio account credentials belong together. In shop Settings, save the full number with country code, the greeting, SMS acknowledgement and desired channel switches. Enable appointment intake if desired. In Twilio, set the number’s incoming webhooks to HTTP POST.

| Channel | Destination |
| --- | --- |
| Voice | `https://cappys.blackholecapital.xyz/twilio/voice` |
| Messaging | `https://cappys.blackholecapital.xyz/twilio/sms` |

Verify with an owner-originated inbound call and text. Check the caller’s CRM history, the inbox and the Settings timestamps. Book a requested visit and confirm the agreed time with the customer. Speech transcription on estimates uses the existing Deepgram binding. Estimate email requires a functioning sender and queue. The chat runtime and existing video session service need their own end-to-end checks.

## Bring over the old records and artwork

Start with a representative export. Verify customer IDs and invoice numbers, compare open balances and recurring amounts, and inspect any rejected rows. Re-importing the same file should report the saved rows as already imported. In Settings, upload the original business sign or logo as PNG, JPEG or WebP, up to 5 MB.
