import { PRICING } from "./plan";

export const appisticStripeScope = "appistic-pro-v1";
export type BillingInterval = "monthly" | "yearly";

export function stripeSettings(env = process.env) {
  const key = env.APPISTIC_STRIPE_SECRET_KEY?.trim() ?? "";
  const secret = env.APPISTIC_STRIPE_WEBHOOK_SECRET?.trim() ?? "";
  const monthly = env.APPISTIC_STRIPE_MONTHLY_PRICE_ID?.trim() ?? "";
  const yearly = env.APPISTIC_STRIPE_YEARLY_PRICE_ID?.trim() ?? "";
  const mode = env.APPISTIC_STRIPE_MODE;
  if ((mode !== "test" && mode !== "live") || !new RegExp("^([sr]k)_" + mode + "_").test(key)
      || !secret.startsWith("whsec_") || !/^price_[A-Za-z0-9]+$/.test(monthly)
      || !/^price_[A-Za-z0-9]+$/.test(yearly) || monthly === yearly) return null;
  return {key, secret, monthly, yearly, live: mode === "live"};
}

export function catalogPriceMatches(price: {
  active: boolean; livemode: boolean; currency: string; unit_amount: number | null;
  recurring: { interval: string; interval_count: number; usage_type: string } | null;
}, interval: BillingInterval, live: boolean) {
  return price.active && price.livemode === live && price.currency === "usd"
    && price.unit_amount === 100 * (interval === "monthly" ? PRICING.proMonthlyUsd : PRICING.proYearlyUsd)
    && price.recurring?.interval === (interval === "monthly" ? "month" : "year")
    && price.recurring.interval_count === 1 && price.recurring.usage_type === "licensed";
}

export function stripeReturnPath(value: string | undefined) {
  return value === "monthly" || value === "yearly" ? "/dashboard/billing?interval=" + value : "/dashboard/billing";
}
