# Appistic Stripe rollout receipt

Status: staging candidate only. Do not enable live sales until the ready checklist passes.

- Appistic billing starts Checkout from the authenticated Appistic account. Provider metadata and the local Stripe customer binding use the account ID, not the purchaser email. A billing return URL never grants access. Signed, replay-safe webhook reconciliation re-reads the Stripe subscription, checks its owner, scope, mode, price and paid invoice, and stores access separately from Paddle.
- WPistic public catalog currently publishes recurring Pro at $5 USD/month and $49 USD/year. It references live prices `price_1UhcUWBUynykllDP0GBvUU5M` and `price_1UhcUXBUynykllDPTVeonF3T`. Those are catalog references, not Dashboard verification. Use the equivalent **existing sandbox** Price IDs for staging; do not create duplicate live products/prices.
- Do not replace Paddle settings, webhooks or current subscribers. Stripe checkout refuses existing local Pro and accounts with Paddle subscription history until those accounts are reviewed. Users with separate grants retain access if the other provider ends.
- The related WPistic marketing draft changes Buy buttons to authenticated Appistic billing instead of allowing an unlinked checkout. Before production, find the actual deployed Pay router and redirect or disable its old Appistic purchase aliases so stale links cannot initiate a second unlinked checkout. Reconcile any past central Stripe Appistic purchases on verified account identity; never import or attach entitlements merely by unverified email.
- Keep Appistic Stripe separate from merchant card checkout and Bookingistic. Do not update prices or billing for other products.

## Staging acceptance

1. Provision a separate Appistic deployment, test database, and isolated Stripe sandbox access, storing credentials in the runtime secret store only. Apply migration 0005 with data backup. Its number avoids the alternate stack's existing 0004.
2. Match both active recurring Prices to the existing Appistic Pro product, USD amounts, one-month/one-year intervals, and the right mode. Configure customer portal and a dedicated endpoint at `/api/webhooks/stripe`, with test- and live-mode secrets never mixed. Subscribe to checkout completion/async success, subscription create/update/delete, and invoice paid/payment failed. Verify if the central WPistic endpoint sees these events; the same payments must not create duplicate fulfillment or mis-link organizations.
3. With a fresh buyer account, follow each marketing cadence through sign-in, complete a sandbox purchase, and verify the same account gets CSV export. Check a second account stays Free, redirect alone cannot grant access, and duplicate events do not add another grant. Exercise failed payment, cancel, renewal and the refund policy (including whether refunds cancel access; the candidate does not revoke solely on a refund). Check dual-provider fixtures and existing Paddle access.
4. Do not flip the live Buy links or the booking/payments copy as a launch claim until the exact candidates, hosted checks, old-route handling, and approved rollback are recorded. A live test charge is not required.

## Rollback

Block all new checkout by setting `APPISTIC_BILLING_PAUSED=true` and holding the affected buy entry points. Keep the Stripe credentials, signed webhook, portal, and migration 0005 in place so existing Stripe grants keep renewing while Paddle continues. Do not fall back to an older image that cannot read Stripe grants once buyers exist. Keep a Stripe-aware rollback image and preserve the webhook and payment audit trail.
