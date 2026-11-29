# Release Cappy’s Electrical

The existing full-stack Worker is `cappys-api` on `cappys.blackholecapital.xyz`. It serves the dashboard, API and provider callbacks. D1 is `cappys-db`, R2 is `cappys-media` and the queue is `cappys-jobs`. The prior deployed version observed during development was `94335c1b-1824-4757-bc82-10968be0d923`.

## Owner sign-in

Each of the two owners signs in on the shop homepage with an email address and password. Settings → Owner account lets them sign out or change their own password. Changing it revokes earlier sessions for that owner. Both owners can use every shop workflow.

On a new installation apply the D1 migrations, then run the following from the release checkout for each empty slot. The helper prompts privately for the password and refuses to overwrite an occupied slot. Use the existing D1 ID from the Cloudflare account. For an already provisioned shop, normal deploys preserve its owners.

```bash
bash scripts/provision-owner.sh 1 "$DATABASE_ID"
bash scripts/provision-owner.sh 2 "$DATABASE_ID"
```

## Deploy the merged source

Use the existing authenticated Black Hole workspace and Node 22.12 or later. Optionally set `CAPPYS_EILA_RUNTIME_URL` to the approved HTTPS office assistant runtime. Run from the Cappy’s checkout on the release host.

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
