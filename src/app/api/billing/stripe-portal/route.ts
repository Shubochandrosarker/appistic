import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { stripeAccounts } from "@/lib/schema";
import { currentUserId } from "@/lib/auth";
import { canonicalPublicBaseUrl, isSameOriginRequest } from "@/lib/request-security";
import { stripeSettings } from "@/lib/stripe-config";
import { stripeClient } from "@/lib/appistic-stripe";

export async function POST(request: Request) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isSameOriginRequest(request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const config = stripeSettings();
  if (!config) return NextResponse.json({ error: "Billing portal unavailable." }, { status: 503 });
  const [account] = await db.select({ customerId: stripeAccounts.customerId }).from(stripeAccounts).where(eq(stripeAccounts.userId, userId));
  if (!account) return NextResponse.json({ error: "No Stripe account is linked." }, { status: 404 });
  try {
    const portal = await stripeClient(config).billingPortal.sessions.create({
      customer: account.customerId, return_url: canonicalPublicBaseUrl() + "/dashboard/billing",
    });
    return NextResponse.json({ url: portal.url });
  } catch {
    return NextResponse.json({ error: "Billing portal unavailable." }, { status: 502 });
  }
}
