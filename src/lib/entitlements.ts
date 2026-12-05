import { and, eq, gt } from "drizzle-orm";
import { db } from "./db";
import { stripeSubscriptions, users } from "./schema";

export type Entitlements = {
  plan: "free" | "pro";
  cards: number;
  leadCapPerMonth: number | null;
  exportCsv: boolean;
  removeBranding: boolean;
  grandfathered: boolean;
};

export function entitlementsForPlan(plan: string): Entitlements {
  if (plan === "pro") {
    return { plan: "pro", cards: 10, leadCapPerMonth: null, exportCsv: true, removeBranding: true, grandfathered: true };
  }
  return { plan: "free", cards: 2, leadCapPerMonth: 50, exportCsv: false, removeBranding: false, grandfathered: false };
}

export async function getEntitlements(userId: string, reader: Pick<typeof db, "select"> = db) {
  const [user] = await reader.select({ plan: users.plan }).from(users).where(eq(users.id, userId)).limit(1);
  if (user?.plan === "pro") return entitlementsForPlan("pro");
  const [stripe] = await reader.select({ id: stripeSubscriptions.subscriptionId }).from(stripeSubscriptions)
    .where(and(eq(stripeSubscriptions.userId, userId), eq(stripeSubscriptions.status, "active"),
      gt(stripeSubscriptions.accessUntil, new Date()))).limit(1);
  return stripe ? { ...entitlementsForPlan("pro"), grandfathered: false } : entitlementsForPlan("free");
}
