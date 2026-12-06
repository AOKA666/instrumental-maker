// The site's plan contract, read from the approved copy the pricing page renders
// (content/pricing.json). Every price, allowance and free-tier limit the home
// page states comes from here, so the page and the contract cannot drift apart.
import pricing from "@/content/pricing.json";

type PlanItem = { title: string; body: string };

export type PlanEntry = {
  name: string;
  prices: string[];
  cloudSplitsPerMonth: number | null;
  maxMinutes: number | null;
  yearly: boolean;
};

const items: PlanItem[] =
  (pricing.sections.find((s) => s.id === "plans")?.items as PlanItem[] | undefined) ?? [];

/** "$4.50 for your first month, then $9/mo" keeps its intro and monthly price. */
function pricesOf(body: string): string[] {
  const found = body.match(/\$[\d.,]+(?:\/mo)?/g) ?? [];
  return Array.from(new Set(found.map((p) => p.replace(/\/mo$/, ""))));
}

function cloudOf(body: string): number | null {
  const m = body.match(/(\d[\d,]*)\s+cloud splits a month/i);
  return m ? Number(m[1].replace(/,/g, "")) : null;
}

function minutesOf(body: string): number | null {
  const m = body.match(/up to\s+(\d+)\s+minutes/i) ?? body.match(/minutes\.$/i);
  return m && /^\d+$/.test(String(m[1])) ? Number(m[1]) : null;
}

export const planEntries: PlanEntry[] = items.map((item) => ({
  name: item.title,
  prices: pricesOf(item.body),
  cloudSplitsPerMonth: cloudOf(item.body),
  maxMinutes: minutesOf(item.body),
  yearly: /year/i.test(item.title),
}));

const paid = planEntries.filter((p) => !p.yearly && p.cloudSplitsPerMonth !== null);
const freeEntry = planEntries.find((p) => /^free$/i.test(p.name));
const byAllowance = [...paid].sort(
  (a, b) => (b.cloudSplitsPerMonth ?? 0) - (a.cloudSplitsPerMonth ?? 0),
);

/** The full cloud allowance of the smallest paid plan: where a free visitor stops. */
export const cloudSplitLimit: number | null = byAllowance[byAllowance.length - 1]?.cloudSplitsPerMonth ?? null;
export const freeMinutes: number | null = freeEntry?.maxMinutes ?? null;

export const entryPlan: PlanEntry | null = byAllowance[byAllowance.length - 1] ?? null;
export const topPlan: PlanEntry | null = byAllowance[0] ?? null;

/** "$4.50" — the first price the contract states for a plan (its entry price). */
export function entryPrice(plan: PlanEntry | null): string | null {
  return plan?.prices[0] ?? null;
}

export function listPrice(plan: PlanEntry | null): string | null {
  return plan?.prices.length ? plan.prices[plan.prices.length - 1] : null;
}
