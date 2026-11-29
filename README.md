# Cappy’s Electrical

Cappy’s daily office runs on one Cloudflare Worker at `cappys.blackholecapital.xyz`. The two owners sign in with email and password. The Electric Ledger shows daily receipts, active plans, paid invoices and outstanding work on illustrated motorcycle gauges. Home brings together the shop instruments, reception inbox, upcoming visits and estimates awaiting review. Customers opens a searchable CRM with contact tiles, shop notes, invoices, estimates and caller history. Billing handles one-time invoices, recorded payments and recurring schedules.

Use Assistant to type or dictate instructions such as “write an invoice for $85” or “book a visit.” Cappy reviews the resulting form before saving. The optional Overwatch runtime answers business questions. Settings holds the original shop artwork, assistant portrait, customer-facing greetings, phone number and channel switches.

## Verification

Use Node 22.12 or later.

```bash
npm ci
npm run check
npm test
npm run build
```

The Worker integration tests run locally with D1, an owner login and simulated provider events. Screenshots use fictional customer records.

- [Desktop dashboard](docs/screenshots/shop-dashboard.jpg)
- [Phone layouts](docs/screenshots/phone-workspace.jpg)
- [Architecture and import behavior](docs/ARCHITECTURE.md)
- [Production setup and release](docs/DEPLOY.md)
