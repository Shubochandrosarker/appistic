import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { stripeAccounts, users } from "@/lib/schema";
import { currentUserId } from "@/lib/auth";
import { eq } from "drizzle-orm";
import { PRICING } from "@/lib/plan";
import { getEntitlements } from "@/lib/entitlements";
import { stripeReturnPath } from "@/lib/stripe-config";
import BillingClient from "./BillingClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Billing - Appistic" };

export default async function Billing({ searchParams }: { searchParams: Promise<{ interval?: string; checkout?: string }> }) {
  const { interval, checkout } = await searchParams;
  const uid = await currentUserId();
  if (!uid) redirect("/login?billing=" + (interval === "monthly" || interval === "yearly" ? interval : "yes"));
  const [user] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
  if (!user) redirect("/login");
  const [account] = await db.select({ id: stripeAccounts.customerId }).from(stripeAccounts).where(eq(stripeAccounts.userId, uid)).limit(1);
  const { plan } = await getEntitlements(uid);
  return <BillingClient
    email={user.email}
    plan={plan}
    legacyBilling={user.plan === "pro" || !!user.paddleSubscriptionId}
    stripeAccount={!!account}
    checkoutPaused={process.env.APPISTIC_BILLING_PAUSED === "true"}
    stripeCheckout={process.env.APPISTIC_STRIPE_ENABLED === "true"}
    portalUrl={process.env.PADDLE_PORTAL_URL || "https://customer-portal.paddle.com/cpl_01m1ycy6ry01sg09dgnyt31pd1"}
    checkoutReturned={checkout === "returned"}
    selected={stripeReturnPath(interval).endsWith("interval=yearly") ? "yearly" : "monthly"}
    pricing={{ monthly: PRICING.proMonthlyUsd, yearly: PRICING.proYearlyUsd }}
  />;
}
