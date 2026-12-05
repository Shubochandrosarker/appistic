"use client";

import Link from "next/link";
import { useState } from "react";

export default function BillingClient({ email, plan, legacyBilling, stripeAccount, stripeCheckout, checkoutPaused, portalUrl, pricing, checkoutReturned, selected }: {
  email: string; plan: string; legacyBilling: boolean; stripeAccount: boolean; stripeCheckout: boolean; checkoutPaused: boolean; portalUrl: string;
  pricing: { monthly: number; yearly: number }; checkoutReturned: boolean; selected: "monthly" | "yearly";
}) {
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  async function open(path: string, interval?: "monthly" | "yearly") {
    setBusy(interval ?? "portal");
    setErr("");
    try {
      const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(interval ? { interval } : {}) });
      const result = await res.json().catch(() => ({}));
      if (res.ok && result.url) window.location.assign(result.url);
      else setErr(result.error || "Billing is temporarily unavailable.");
    } catch {
      setErr("Billing is temporarily unavailable.");
    } finally {
      setBusy("");
    }
  }

  return (
    <main className="mx-auto max-w-2xl px-6 py-12">
      <Link href="/dashboard" className="text-sm a-mut hover:opacity-70">Dashboard</Link>
      <h1 className="mt-3 text-3xl font-extrabold">Billing</h1>
      <p className="mt-1 a-mut">{email} · Current plan: <b className="text-white">{plan === "pro" ? "Pro" : "Free"}</b></p>
      {checkoutReturned && plan !== "pro" && <p role="status" className="mt-4 text-sm">Waiting for Stripe payment confirmation. <button className="underline" onClick={() => window.location.reload()}>Refresh status</button></p>}
      {plan !== "pro" && checkoutPaused && <p role="status" className="mt-4 text-sm">New subscriptions are temporarily paused.</p>}
      {plan !== "pro" && !checkoutPaused && !(stripeCheckout && legacyBilling) && !(stripeAccount && !stripeCheckout) && (
        <div className="a-card mt-8 p-7">
          <h2 className="text-lg font-bold">Upgrade to Pro</h2>
          <p className="mt-1 text-sm a-mut">10 cards · unlimited leads · CSV export · no Appistic branding</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {(["monthly", "yearly"] as const).map(interval => (
              <button key={interval} onClick={() => open("/api/billing/checkout", interval)} disabled={!!busy}
                className={(selected === interval ? "a-btn" : "a-card") + " py-3 text-sm"}>
                {busy === interval ? "Opening…" : interval === "monthly" ? "$" + pricing.monthly + "/month" : "$" + pricing.yearly + "/year"}
              </button>
            ))}
          </div>
          <p className="mt-4 text-xs a-mut">Secure checkout by {stripeCheckout ? "Stripe" : "Paddle"}</p>
        </div>
      )}
      {(legacyBilling || stripeAccount) && (
        <div className="a-card mt-8 p-7">
          <h2 className="font-semibold">Manage billing</h2>
          {legacyBilling && <a href={portalUrl} target="_blank" rel="noreferrer" className="a-btn mt-4 inline-block px-5 py-2.5 text-sm">Open Paddle portal</a>}
          {stripeAccount && <button onClick={() => open("/api/billing/stripe-portal")} disabled={!!busy} className="a-btn mt-4 inline-block px-5 py-2.5 text-sm">Open Stripe portal</button>}
        </div>
      )}
      {err && <p role="alert" className="mt-3 text-sm text-red-400">{err}</p>}
      <p className="mt-10 text-xs a-mut">Need help? <a className="underline" href="mailto:hello@wordpressistic.com">hello@wordpressistic.com</a></p>
    </main>
  );
}
