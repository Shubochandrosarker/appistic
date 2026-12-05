import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { stripeAccounts, users } from "@/lib/schema";
import { currentUserId } from "@/lib/auth";
import { eq } from "drizzle-orm";
import { PRICING } from "@/lib/plan";
import { isSameOriginRequest } from "@/lib/request-security";
import { getEntitlements } from "@/lib/entitlements";

import { beginStripeCheckout, StripeCheckoutUnavailable, StripeSubscriptionExists } from "@/lib/appistic-stripe";
import { stripeSettings } from "@/lib/stripe-config";

export const dynamic = "force-dynamic";

/**
 * Server-side Paddle checkout: creates a transaction via API (works from any
 * domain — no Paddle domain approval needed) and returns the hosted checkout URL.
 * custom_data.userId lets the webhook grant Pro to the right account.
 */
export async function POST(req: Request) {
  const uid = await currentUserId();
  if (!uid) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!isSameOriginRequest(req)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  if (process.env.APPISTIC_BILLING_PAUSED === "true") return NextResponse.json({ error: "New subscriptions are temporarily paused." }, { status: 503 });
  const [user] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const entitlements = await getEntitlements(uid);
  if (entitlements.plan === "pro") return NextResponse.json({ error: "Already on Pro." }, { status: 400 });

  const body = await req.json().catch(() => null);
  const interval = body?.interval;
  if (interval !== "monthly" && interval !== "yearly") {
    return NextResponse.json({ error: "Choose monthly or yearly billing." }, { status: 400 });
  }
  if (process.env.APPISTIC_STRIPE_ENABLED === "true") {
    const config = stripeSettings();
    if (!config) return NextResponse.json({ error: "Stripe checkout is not available yet." }, { status: 503 });
    try {
      return NextResponse.json({ url: await beginStripeCheckout(uid, interval, config) });
    } catch (error) {
      if (error instanceof StripeSubscriptionExists) {
        return NextResponse.json({ error: "This account has an existing subscription. Use Billing to manage it or contact support." }, { status: 409 });
      }
      return NextResponse.json({ error: error instanceof StripeCheckoutUnavailable && error.message ? error.message : "Stripe checkout is temporarily unavailable." }, { status: 503 });
    }
  }
  const [stripeAccount] = await db.select({ id: stripeAccounts.customerId }).from(stripeAccounts).where(eq(stripeAccounts.userId, uid)).limit(1);
  if (stripeAccount) return NextResponse.json({ error: "Use your existing Stripe billing account or contact support." }, { status: 409 });
  const key = process.env.PADDLE_API_KEY;
  const priceId = interval === "yearly" ? PRICING.proYearlyPriceId : PRICING.proMonthlyPriceId;
  if (!key || !priceId || priceId === "PENDING") {
    return NextResponse.json({ error: "Checkout is being set up — try again shortly." }, { status: 503 });
  }

  const payload: Record<string, unknown> = {
    items: [{ price_id: priceId, quantity: 1 }],
    customer: { email: user.email },
    custom_data: { userId: uid },
  };
  // Host the Paddle checkout on our own branded pay page (pay.wpistic.com auto-resumes _ptxn).
  payload.checkout = { url: "https://pay.wpistic.com" };

  let res = await fetch("https://api.paddle.com/transactions", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  let j = await res.json().catch(() => null);
  // retry without checkout.settings if unsupported
  if (!res.ok && j?.error) {
    delete payload.checkout;
    res = await fetch("https://api.paddle.com/transactions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    j = await res.json().catch(() => null);
  }
  const url = j?.data?.checkout?.url || j?.data?.url;
  if (res.ok && url) return NextResponse.json({ url });
  return NextResponse.json({ error: "Could not start checkout. Try again." }, { status: 502 });
}
