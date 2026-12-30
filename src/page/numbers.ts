// What the numbers of a project say. Pure, so it can be tested without a browser.
import { reasonText } from "@acharapakha/factory-client/words";
import type { Attempt, Cost, Numbers } from "../reads.ts";

export { numbersAreOld } from "./controller.ts";

export const ENDS = ["delivered", "failed", "cancelled", "taken_over"] as const;
export const endWord = (end: string) => (end === "taken_over" ? "Taken over" : end);
export interface Money {
  readonly cents: number;
  /** What it says about the real sum at list prices. */
  readonly bound: "exact" | "at_least" | "at_most" | "about";
}
export function sum(costs: readonly Cost[]): Money | undefined {
  const priced = costs.filter(({ usd }) => usd !== null);
  if (priced.length === 0) return undefined;
  return {
    // The contract gives whole cents.
    cents: priced.reduce((total, { usd }) => total + Math.round(Number(usd) * 100), 0),
    bound: boundOf(
      costs.some(({ usd, unpriced }) => usd === null || unpriced > 0),
      priced.some(({ atMost }) => atMost),
    ),
  };
}
const boundOf = (least: boolean, most: boolean): Money["bound"] =>
  least ? (most ? "about" : "at_least") : most ? "at_most" : "exact";

export const failureCode = (attempt: Attempt) => attempt.endReason?.split(":")[0] ?? "";
export const failureReason = (code: string) => (code === "" ? "No reason is recorded." : reasonText(code));

const BOUNDS = { exact: "", at_least: "at least ", at_most: "at most ", about: "about " } as const;
export const usd = ({ cents, bound }: Money): string =>
  `${BOUNDS[bound]}$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function attemptCost(cost: Cost): string | undefined {
  const money = sum([cost]);
  return money && usd(money).replace(/^./, (first) => first.toUpperCase());
}

export const HIGHER_RATE = "A higher rate may have been counted";

/** What all tries of the item's ticket cost, with the reason for each part that isn't known. */
export function ticketCost({ spend }: Numbers, itemId: string): string {
  if (!spend) return "Cost unknown · Prices unavailable";
  const ticket = spend.tickets.find(({ tries }) => tries.some((start) => start.itemId === itemId));
  const cost = ticket?.total ?? spend.unlinked?.find((start) => start.itemId === itemId)?.cost;
  if (!cost) return "Cost unknown · Not in the spending report";
  const money = sum([cost]);
  if (!money) return "Cost unknown · No run has a price";
  const tries = ticket?.tries.length ?? 1;
  return [
    `Est. cost ${usd(money)}${tries > 1 ? ` for ${tries} tries` : ""}`,
    cost.unpriced > 0 && `${counted(cost.unpriced, "run")} without a price`,
    cost.atMost && HIGHER_RATE,
  ]
    .filter(Boolean)
    .join(" · ");
}

export const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
