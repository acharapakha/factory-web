// What the board and the page of an item both show.
import type { ReactNode } from "react";
import type { Critical } from "../reads.ts";
import type { Problem } from "./source.ts";
import { age, type Card, clock, looks, type State } from "./view.ts";

export const PROBLEMS: Readonly<Record<Problem, string>> = {
  offline:
    "The board doesn't answer. The terminal in which pnpm factory:up runs says why. If it doesn't run, start it.",
  no_answer:
    "The factory doesn't answer. The terminal in which pnpm factory:up runs says why. If it doesn't run, start it.",
  no_project: "This factory has no project with the ID in the page's address. Open one from the list of all projects.",
  login_refused:
    "The factory no longer accepts the board's login. Stop pnpm factory:up and start it again: that gives it a new one.",
};

export function Since({
  word,
  at,
  now,
}: {
  readonly word: string;
  readonly at: string | undefined;
  readonly now: number;
}) {
  if (at === undefined) return <p className="since">{word}: unknown when</p>;
  return (
    <p className="since">
      {word} <time dateTime={at}>{clock(at)}</time>, {age(at, now)}
    </p>
  );
}

export function StateWord({ state, count }: { readonly state: State; readonly count?: number }) {
  const { word, mark } = looks[state];
  return (
    <span className="stateWord" data-state={state}>
      <span aria-hidden="true">{mark}</span> {count === undefined ? word : `${count} ${word.toLowerCase()}`}
    </span>
  );
}

interface Name {
  readonly itemId?: string | undefined;
  readonly ticket: string;
  readonly title?: string | undefined;
}
/** The name of an item, as the link to its page when there is one. */
export function Heading({ itemId, ticket, title }: Name) {
  const name = (
    <>
      <code>{ticket}</code> {title}
    </>
  );
  return <h3>{itemId === undefined ? name : <a href={itemLink(itemId)}>{name}</a>}</h3>;
}

export function PullRequest({ pullRequest }: Pick<Card, "pullRequest">) {
  if (!pullRequest) return null;
  const text = `Pull request ${pullRequest.label}`;
  return pullRequest.url === undefined ? (
    <p>{text}</p>
  ) : (
    <a href={pullRequest.url} target="_blank" rel="noreferrer">
      {text}
    </a>
  );
}

export function CriticalWord({ critical }: { readonly critical: Critical }) {
  switch (critical.state) {
    case "critical":
      return (
        <div className="critical">
          <strong>Critical change</strong>
          <ul>
            {[...new Set(critical.hits.map(({ reason }) => reason))].map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </div>
      );
    case "not_critical":
      return <p>No rule calls it critical</p>;
    case "unknown":
      return (
        <p className="critical">
          <strong>Unknown whether the change is critical</strong>
        </p>
      );
  }
}

export const Warning = ({ children }: { readonly children: ReactNode }) => <p className="warn">{children}</p>;
const ITEM = "#/items/";
export const itemLink = (itemId: string) => `${ITEM}${itemId}`;
/** A place on the page of an item: an address of numbers only, whatever the files are called. */
export const placeOn = (itemId: string, request: number, file?: number) =>
  `/items/${itemId}/${request}/${file ?? "decide"}`;
/** Puts the focus on the link to an item, also when the part of the board that holds it is folded. */
export function focusLinkTo(itemId: string) {
  const link = document.querySelector<HTMLElement>(`a[href="${itemLink(CSS.escape(itemId))}"]`);
  const folded = link?.closest("details");
  if (folded) folded.open = true;
  link?.focus();
}
