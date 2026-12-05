import Stripe from "stripe";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "./db";
import { users, stripeAccounts, stripeSubscriptions, stripeEvents } from "./schema";
import { canonicalPublicBaseUrl } from "./request-security";
import { appisticStripeScope, catalogPriceMatches, stripeSettings, type BillingInterval } from "./stripe-config";

type Settings = NonNullable<ReturnType<typeof stripeSettings>>;
export const stripeClient = (config: Settings) => new Stripe(config.key, { timeout: 8000, maxNetworkRetries: 1 });
function providerId(value: string | { id: string } | null | undefined) {
  return typeof value === "string" ? value : value?.id;
}

export class StripeCheckoutUnavailable extends Error {}
export class StripeSubscriptionExists extends Error {}

export async function beginStripeCheckout(userId: string, interval: BillingInterval, config: Settings, stripe = stripeClient(config)) {
  const origin = canonicalPublicBaseUrl();
  const priceId = config[interval];
  const price = await stripe.prices.retrieve(priceId);
  if (!catalogPriceMatches(price, interval, config.live)) throw new StripeCheckoutUnavailable();
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`);
    const [user] = await tx.select({ plan: users.plan, paddleSubscriptionId: users.paddleSubscriptionId }).from(users).where(eq(users.id, userId));
    if (!user) throw new StripeCheckoutUnavailable();
    if (user.plan === "pro" || user.paddleSubscriptionId) throw new StripeSubscriptionExists();
    const [grant] = await tx.select({ id: stripeSubscriptions.subscriptionId }).from(stripeSubscriptions)
      .where(and(eq(stripeSubscriptions.userId, userId), eq(stripeSubscriptions.status, "active"), gt(stripeSubscriptions.accessUntil, new Date()))).limit(1);
    if (grant) throw new StripeSubscriptionExists();
    let [account] = await tx.select().from(stripeAccounts).where(eq(stripeAccounts.userId, userId));
    if (!account) {
      // Do not match or grant access by email. The authenticated Appistic ID owns this customer.
      const customer = await stripe.customers.create({ metadata: { appistic_scope: appisticStripeScope, appistic_user_id: userId } },
        { idempotencyKey: "appistic-customer-v1:" + userId });
      if (customer.livemode !== config.live) throw new StripeCheckoutUnavailable();
      [account] = await tx.insert(stripeAccounts).values({ userId, customerId: customer.id }).returning();
    }
    if (account.sessionId) {
      const session = await stripe.checkout.sessions.retrieve(account.sessionId);
      if (session.status === "open" && session.url) {
        if (account.sessionInterval !== interval) throw new StripeCheckoutUnavailable("A checkout is already open for the other billing interval. Complete it or wait for it to expire.");
        return session.url;
      }
    }
    const existing = await stripe.subscriptions.list({ customer: account.customerId, status: "all", limit: 20 });
    if (existing.data.some(s => !["canceled", "incomplete_expired"].includes(s.status))) throw new StripeSubscriptionExists();
    const metadata = { appistic_scope: appisticStripeScope, appistic_user_id: userId };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription", customer: account.customerId, client_reference_id: userId, metadata,
      line_items: [{ price: priceId, quantity: 1 }],
      subscription_data: { metadata },
      success_url: origin + "/dashboard/billing?checkout=returned",
      cancel_url: origin + "/dashboard/billing",
    }, { idempotencyKey: "appistic-checkout-v1:" + userId + ":" + (account.sessionId || "first") + ":" + priceId });
    if (session.livemode !== config.live || !session.url) throw new StripeCheckoutUnavailable();
    await tx.update(stripeAccounts).set({ sessionId: session.id, sessionInterval: interval }).where(eq(stripeAccounts.userId, userId));
    return session.url;
  });
}

export async function syncStripeSubscription(event: Stripe.Event, config: Settings, stripe = stripeClient(config)) {
  let customerId: string | undefined;
  let subscriptionId: string | undefined;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      if (session.mode !== "subscription" || session.metadata?.appistic_scope !== appisticStripeScope) return "ignored";
      customerId = providerId(session.customer);
      subscriptionId = providerId(session.subscription);
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted": {
      const subscription = event.data.object;
      customerId = providerId(subscription.customer);
      subscriptionId = subscription.id;
      break;
    }
    case "invoice.paid":
    case "invoice.payment_failed": {
      const invoice = event.data.object;
      customerId = providerId(invoice.customer);
      subscriptionId = providerId(invoice.parent?.subscription_details?.subscription);
      break;
    }
    default: return "ignored";
  }
  if (event.livemode !== config.live || !customerId || !subscriptionId) return "ignored";
  return db.transaction(async tx => {
    // Keep the same lock order as checkout and serialize current-state reads.
    const [owner] = await tx.select({ userId: stripeAccounts.userId }).from(stripeAccounts).where(eq(stripeAccounts.customerId, customerId));
    if (!owner) return "ignored";
    await tx.execute(sql`SELECT id FROM users WHERE id = ${owner.userId} FOR UPDATE`);
    const [account] = await tx.select().from(stripeAccounts).where(eq(stripeAccounts.customerId, customerId)).for("update");
    if (!account) return "ignored";
    const [receipt] = await tx.insert(stripeEvents).values({ eventId: event.id }).onConflictDoNothing().returning();
    if (!receipt) return "duplicate";
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["latest_invoice"] });
    if (subscription.livemode !== config.live || providerId(subscription.customer) !== account.customerId
      || subscription.metadata.appistic_scope !== appisticStripeScope || subscription.metadata.appistic_user_id !== account.userId)
      return "ignored";
    const item = subscription.items.data.length === 1 ? subscription.items.data[0] : null;
    const valid = item && !subscription.items.has_more && item.quantity === 1 && [config.monthly, config.yearly].includes(item.price.id);
    const invoice = subscription.latest_invoice;
    const paid = invoice && typeof invoice !== "string" && invoice.status === "paid" && invoice.amount_paid > 0;
    let status: string = valid ? subscription.status : "ineligible";
    let accessUntil = valid && Number.isFinite(item.current_period_end) ? new Date(item.current_period_end * 1000) : null;
    if (status === "active" && !paid) {
      // Do not grant an initial unpaid checkout or extend an unpaid renewal.
      const [prior] = await tx.select().from(stripeSubscriptions)
        .where(and(eq(stripeSubscriptions.subscriptionId, subscriptionId), eq(stripeSubscriptions.userId, account.userId)));
      accessUntil = prior?.status === "active" ? prior.accessUntil : null;
      if (!accessUntil) status = "unpaid";
    }
    await tx.insert(stripeSubscriptions).values({ subscriptionId, userId: account.userId, status, accessUntil })
      .onConflictDoUpdate({ target: stripeSubscriptions.subscriptionId, set: { status, accessUntil },
        setWhere: eq(stripeSubscriptions.userId, account.userId) });
    return "applied";
  });
}
