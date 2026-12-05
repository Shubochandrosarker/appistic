import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import test from "node:test";
import Stripe from "stripe";
import { beginStripeCheckout, StripeCheckoutUnavailable, StripeSubscriptionExists, syncStripeSubscription } from "../src/lib/appistic-stripe";
import { closeDatabase, db } from "../src/lib/db";
import { getEntitlements } from "../src/lib/entitlements";
import { stripeAccounts, stripeEvents, users } from "../src/lib/schema";
import { appisticStripeScope, catalogPriceMatches, stripeReturnPath, stripeSettings } from "../src/lib/stripe-config";
import { eq } from "drizzle-orm";
import { handlePaddleWebhook } from "../src/lib/paddle-hook";
import { POST as receive } from "../src/app/api/webhooks/stripe/route";

const staging = process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === "/appistic_test";
const config = { key: "sk_test_fixture", secret: "whsec_fixture", monthly: "price_testmonth", yearly: "price_testyear", live: false };
const monthly = { active: true, livemode: false, currency: "usd", unit_amount: 500, recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };

test("price validation, environment and return routes fail closed", () => {
  assert.equal(catalogPriceMatches(monthly, "monthly", false), true);
  assert.equal(catalogPriceMatches(monthly, "yearly", false), false);
  assert.equal(catalogPriceMatches(monthly, "monthly", true), false);
  assert.equal(catalogPriceMatches({ ...monthly, unit_amount: 501 }, "monthly", false), false);
  assert.equal(catalogPriceMatches({ ...monthly, currency: "eur" }, "monthly", false), false);
  assert.equal(stripeSettings({ ...process.env, APPISTIC_STRIPE_MODE: "live", APPISTIC_STRIPE_SECRET_KEY: config.key }), null);
  assert.equal(stripeReturnPath("https://outside.example"), "/dashboard/billing");
  assert.equal(stripeReturnPath("yearly"), "/dashboard/billing?interval=yearly");
});

test("Stripe checkout is account-bound; paid events unlock export without changing legacy Paddle", { skip: !staging }, async () => {
  const buyer = randomUUID();
  const legacy = randomUUID();
  const other = randomUUID();
  await db.insert(users).values([
    { id: buyer, email: buyer + "@example.test", passwordHash: "fixture" },
    { id: legacy, email: legacy + "@example.test", passwordHash: "fixture", plan: "pro", paddleSubscriptionId: "legacy_fixture" },
    { id: other, email: other + "@example.test", passwordHash: "fixture" },
  ]);
  const customer = "cus_fixture_" + buyer;
  const sub = "sub_fixture_" + buyer;
  let checkoutCalls = 0;
  let providerCalls = 0;
  let status = "active";
  let paid = false;
  let priceId = config.monthly;
  let providerUser = buyer;
  let sessionOpen = true;
  const checkout = { id: "cs_test_fixture", livemode: false, status: "open", url: "https://checkout.stripe.com/c/pay/cs_test_fixture" };
  const fake = {
    prices: { retrieve: async (id: string) => id === config.yearly
      ? { ...monthly, unit_amount: 4900, recurring: { ...monthly.recurring, interval: "year" } } : monthly },
    customers: { create: async () => ({ id: customer, livemode: false }) },
    checkout: { sessions: {
      retrieve: async () => ({ ...checkout, status: sessionOpen ? "open" : "complete" }),
      create: async (arg: Stripe.Checkout.SessionCreateParams) => {
        checkoutCalls++;
        assert.equal(arg.customer, customer);
        assert.equal(arg.client_reference_id, buyer);
        assert.equal(arg.subscription_data?.metadata?.appistic_user_id, buyer);
        assert.deepEqual(arg.line_items, [{ price: config.monthly, quantity: 1 }]);
        assert.match(arg.success_url || "", /\/dashboard\/billing\?checkout=returned$/);
        return checkout;
      },
    } },
    subscriptions: {
      list: async () => ({ data: sessionOpen ? [] : [{ status }] }),
      retrieve: async () => {
        providerCalls++;
        return { id: sub, livemode: false, status, customer,
          latest_invoice: { status: paid ? "paid" : "open", amount_paid: paid ? 500 : 0 },
          metadata: { appistic_scope: appisticStripeScope, appistic_user_id: providerUser },
          items: { has_more: false, data: [{ price: { id: priceId }, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 86400 }] } };
      },
    },
  } as unknown as Stripe;
  const event = (id: string, override = {}) => ({
    id: id + buyer, type: "customer.subscription.updated", livemode: false, data: { object: { id: sub, customer } }, ...override,
  }) as unknown as Stripe.Event;
  process.env.PUBLIC_BASE_URL ||= "http://localhost:3300";
  assert.equal((await getEntitlements(buyer)).exportCsv, false);
  await assert.rejects(beginStripeCheckout(legacy, "monthly", config, fake), StripeSubscriptionExists);
  assert.deepEqual(await Promise.all([beginStripeCheckout(buyer, "monthly", config, fake), beginStripeCheckout(buyer, "monthly", config, fake)]), [checkout.url, checkout.url]);
  assert.equal(checkoutCalls, 1);
  await assert.rejects(beginStripeCheckout(buyer, "yearly", config, fake), StripeCheckoutUnavailable);
  assert.equal((await db.select().from(stripeAccounts)).some(row => row.userId === buyer && row.customerId === customer), true);
  assert.equal(await syncStripeSubscription(event("live", { livemode: true }), config, fake), "ignored");
  assert.equal(await syncStripeSubscription(event("unpaid"), config, fake), "applied");
  assert.equal((await getEntitlements(buyer)).exportCsv, false);
  paid = true;
  priceId = "price_unrelated";
  assert.equal(await syncStripeSubscription(event("wrongprice"), config, fake), "applied");
  assert.equal((await getEntitlements(buyer)).exportCsv, false);
  priceId = config.monthly;
  providerUser = other;
  assert.equal(await syncStripeSubscription(event("other-owner"), config, fake), "ignored");
  providerUser = buyer;
  sessionOpen = false;
  const completed = event("paid");
  assert.equal(await syncStripeSubscription(completed, config, fake), "applied");
  const paidCalls = providerCalls;
  assert.equal(await syncStripeSubscription(completed, config, fake), "duplicate");
  assert.equal(providerCalls, paidCalls);
  assert.equal((await getEntitlements(buyer)).exportCsv, true);
  assert.equal((await getEntitlements(other)).exportCsv, false);
  await assert.rejects(beginStripeCheckout(buyer, "monthly", config, fake), StripeSubscriptionExists);
  process.env.PADDLE_WEBHOOK_SECRET = "fixture_old_paddle";
  process.env.PADDLE_PRO_MONTHLY_PRICE_ID = "pri_old_paddle";
  const paddle = async (type: string, paddleStatus: string, occurredAt: Date) => {
    const raw = JSON.stringify({
      event_id: type + occurredAt.getTime() + buyer, event_type: type, occurred_at: occurredAt.toISOString(),
      data: { id: "sub_old_paddle", status: paddleStatus, custom_data: { userId: buyer }, items: [{ price: { id: "pri_old_paddle" } }] },
    });
    const t = Math.floor(Date.now() / 1000);
    const hash = createHmac("sha256", "fixture_old_paddle").update(t + ":" + raw).digest("hex");
    const result = await handlePaddleWebhook(new Request("http://localhost/api/webhooks/paddle", { method: "POST", body: raw,
      headers: { "paddle-signature": "ts=" + t + ";h1=" + hash } }));
    assert.equal(result.status, 200);
  };
  const t = Date.now();
  await paddle("subscription.active", "active", new Date(t - 3000));
  await paddle("subscription.canceled", "canceled", new Date(t - 1000));
  await paddle("subscription.updated", "active", new Date(t - 2000));
  assert.equal((await db.select({ plan: users.plan }).from(users).where(eq(users.id, buyer)))[0].plan, "free");
  assert.equal((await getEntitlements(buyer)).exportCsv, true);
  await paddle("subscription.updated", "active", new Date(t));
  status = "canceled";
  assert.equal(await syncStripeSubscription(event("old-event-after-cancel"), config, fake), "applied");
  assert.equal((await getEntitlements(buyer)).exportCsv, true);
  await paddle("subscription.canceled", "canceled", new Date(t + 1000));
  assert.equal((await getEntitlements(buyer)).exportCsv, false);
  assert.equal((await getEntitlements(legacy)).exportCsv, true);
  assert.equal((await db.select().from(stripeEvents)).filter(e => e.eventId === completed.id).length, 1);
});

test("webhook route rejects forged signatures and ignores a signed unrelated event", { skip: !staging }, async () => {
  Object.assign(process.env, {
    APPISTIC_STRIPE_MODE: "test",
    APPISTIC_STRIPE_SECRET_KEY: config.key,
    APPISTIC_STRIPE_WEBHOOK_SECRET: config.secret,
    APPISTIC_STRIPE_MONTHLY_PRICE_ID: config.monthly,
    APPISTIC_STRIPE_YEARLY_PRICE_ID: config.yearly,
  });
  const payload = JSON.stringify({ id: "evt_fixture_unrelated", type: "customer.created", livemode: false, data: { object: {} } });
  const req = (signature: string) => new Request("http://localhost/api/webhooks/stripe", {
    method: "POST", headers: { "stripe-signature": signature }, body: payload,
  });
  assert.equal((await receive(req("invalid"))).status, 400);
  const stripe = new Stripe(config.key);
  const signed = stripe.webhooks.generateTestHeaderString({ payload, secret: config.secret });
  const result = await receive(req(signed));
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { result: "ignored" });
});
test.after(async () => { await closeDatabase(); });
