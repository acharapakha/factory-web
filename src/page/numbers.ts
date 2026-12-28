// What the numbers of a project say. Pure, so it can be tested without a browser.
import { reasonText } from "@acharapakha/factory-client/words";
import type { Attempt, Cost } from "../reads.ts";
import type { Counted } from "./controller.ts";

export const numbersAreOld = (answer: Counted, now: number) =>
  answer.state === "read" && (answer.failed || now - Date.parse(answer.numbers.asOf) > 60_000);

export const ENDS = ["delivered", "failed", "cancelled"] as const;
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

export const counted = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;
