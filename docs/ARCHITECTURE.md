# Cappy’s shop workspace

The Worker serves the React dashboard and owns one dedicated D1 database. Customer details, invoices, schedules, reception and appointment history live in D1. Owner-uploaded artwork lives in R2. The original business logo can be uploaded in Settings and replaces the interim wordmark.

## Owner and provider traffic

A maximum of two privately provisioned owners sign in with email and password. Each account has an independent scrypt verifier. The Worker checks an expiring server-side session on every private API request. Session cookies are HttpOnly and Secure. Browser mutations check the request origin. The public health endpoint and signed Twilio and Stripe callbacks work independently of a shop login.

## Regular and recurring billing

An invoice records the customer, amount, work description, reference and optional due date. Cappy can print it, record cash, check or transfer, or create a customer-facing Stripe Checkout link for the unpaid balance. Close an outstanding checkout before recording an offline payment.

A recurring schedule is pending until Cappy starts setup and the customer completes hosted authorization. Setup stores the provider request parameters and a stable idempotency key before contacting Stripe. Reopening the same authorization retrieves the same session. A session with an uncertain outcome beyond the provider’s idempotency window requires reconciliation. Existing external authorizations from the previous release require reconciliation in the same merchant account before issuing another.

The signed webhook reconciles invoice payment, subscription status and recurring receipts. Receipt IDs prevent duplicate monthly totals. Cappy can pause or resume collection in the workspace. Authorized price and cadence changes are managed in Cappy’s Stripe account and reconciled from subscription events.

The source review found checkout and voice paths in the old client that the bound Workers did not implement. This release uses Cappy’s merchant account for Checkout and processes Cappy’s signed inbound forms on the shop domain.

## Legacy billing exports

Customers and Billing both open the same importer. CSV, semicolon-separated and tab-separated text are supported, including quoted delimiters, embedded newlines, classic Mac returns, UTF-8 BOM, UTF-16 BOM and Windows-1252. Files are limited to 2 MB each. Split larger exports along record boundaries and include the header in every file.

Review the field mapping and sample before confirming. Map a general Amount column to its intended purpose. Common account IDs, names, contact details, customer notes, invoice references, original amounts, remaining balances, payment dates, frequencies and next bill dates are recognized. Enter dates as YYYY-MM-DD or US M/D/YYYY. A zero balance alone cannot reconstruct an invoice’s original total.

Each row commits its customer, invoice and pending recurring schedule together. Stable row fingerprints make retries safe. Known legacy IDs and matching identifiers resolve customers. Conflicting identities, invoice totals or existing schedules are listed by record number for review. An original invoice number distinguishes separate invoices with identical amounts and terms. A historical paid invoice with an unknown payment date is retained without assigning it to the current month.

The initial migration’s sample contacts are hidden from the working directory unless they have business activity. Existing IDs and customer relationships are preserved.

## Reception and the office assistant

A signed call gets the configured greeting and a speech prompt. The transcript lands in the shop inbox. Signed SMS can receive a configured reply or an acknowledgement for an appointment, estimate or callback request. The number and sending Twilio account must both match. Known callers link to their customer record. New numbers create a contact, and a shared number with multiple matches stays unassigned. SMS opt-out keywords and provider opt-out events suppress application replies.

The optional runtime classifies inbound requests using the caller’s message. A timeout falls back to local routing. Customer-facing replies use the saved business wording and never announce a confirmed appointment. Cappy can review, book, reschedule and close requests. The shop schedule stores UTC instants and renders phone-local times. Inform the customer of a confirmed time using Call or Text in their record. A sole technician cannot reserve two visits with the same start time.

The owner assistant can open editable invoice, estimate, contact and appointment forms by typed instruction or supported dictation. Estimate delivery still requires a review and approval. Owner-only operational context can be sent to the configured Overwatch runtime. Voice transcription, approved email delivery and video use the existing provider integrations.
