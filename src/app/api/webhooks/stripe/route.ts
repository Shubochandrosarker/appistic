import { NextResponse } from "next/server";
import { stripeClient, syncStripeSubscription } from "@/lib/appistic-stripe";
import { stripeSettings } from "@/lib/stripe-config";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = stripeSettings();
  if (!config) return NextResponse.json({ error: "Stripe not configured" }, { status: 503 });
  const signature = request.headers.get("stripe-signature");
  if (!signature) return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  const stripe = stripeClient(config);
  let event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, config.secret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }
  try {
    return NextResponse.json({ result: await syncStripeSubscription(event, config, stripe) });
  } catch {
    return NextResponse.json({ error: "Retry synchronization" }, { status: 503 });
  }
}
