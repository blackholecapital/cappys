# Release Cappy’s Electrical

The existing full-stack Worker is `cappys-api` on `cappys.blackholecapital.xyz`. It serves the dashboard, API and provider callbacks. D1 is `cappys-db`, R2 is `cappys-media` and the queue is `cappys-jobs`.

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

The bootstrap installs the locked dependencies, runs checks, resolves the live resources, applies D1 migrations and deploys the Worker and assets. It restores the tracked configuration afterward. Migration 0005 adds profile and invoice fields and the PayMe tables. It retains the earlier invoices, schedules, owners and customer IDs. Before the first production import, retain the original export and confirm the shop database’s recovery point.

After deployment, verify one allowed sign-in on a phone, sign-out, the private customer route’s anonymous denial and the public health response. Open a known customer from the directory. One-time invoices, cash/check recording and manual schedules work independently of a card provider.

## Connect card payments

Open Settings → PayMe checkout to manage the public shop information, invoice defaults, coupons, recurring plan catalog and offline payment instructions. Owners can issue itemized invoices and share payment requests while setting up cards.

On a fresh deployment, provide one dedicated 32-byte encryption key for the shop. Retain the same secret across releases and restores. This command creates the key for a new installation.

```bash
openssl rand -base64 32 | npx wrangler secret put CAPPYS_CHECKOUT_WRAP_KEY --config worker/wrangler.toml
```

Under Processor, use the merchant key for Cappy’s own Stripe account and the signing secret for its Cappy’s webhook. The Worker verifies the merchant account and stores the pair encrypted in D1. A previously provisioned shop-specific Worker credential pair continues to work until an owner connects through Settings.

In that merchant account, register `https://cappys.blackholecapital.xyz/payments/stripe` for these events using the webhook API version matching the locked Stripe SDK (`2026-08-26.dahlia`).

- `checkout.session.completed`, `checkout.session.async_payment_succeeded` and `checkout.session.expired`
- `customer.subscription.updated` and `customer.subscription.deleted`
- `invoice.paid`

Settings displays the connection and whether it uses live or test mode. A signed paid receipt provides settlement evidence. An old authorization with an unknown outcome should be reconciled in Stripe before starting another one.

## Route the business phone

Verify that the number and the existing Twilio account credentials belong together. In shop Settings, save the full number with country code, the greeting, SMS acknowledgement and desired channel switches. Enable appointment intake if desired. In Twilio, set the number’s incoming webhooks to HTTP POST.

| Channel | Destination |
| --- | --- |
| Voice | `https://cappys.blackholecapital.xyz/twilio/voice` |
| Messaging | `https://cappys.blackholecapital.xyz/twilio/sms` |

Verify with an owner-originated inbound call and text. Check the caller’s CRM history, the inbox and the Settings timestamps. Book a requested visit and confirm the agreed time with the customer. Speech transcription on estimates uses the existing Deepgram binding. Estimate email requires a functioning sender and queue. The chat runtime and existing video session service need their own end-to-end checks.

## Bring over the old records and artwork

Start with a representative export. Verify customer IDs and invoice numbers, compare open balances and recurring amounts, and inspect any rejected rows. Re-importing the same file should report the saved rows as already imported. In Settings, upload the original business sign or logo as PNG, JPEG or WebP, up to 5 MB.
