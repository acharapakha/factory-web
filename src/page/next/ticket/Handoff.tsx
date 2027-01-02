import { useState } from "react";
import type { Board } from "../../../reads.ts";
import { PullRequest } from "../../parts.tsx";
import { clock } from "../../view.ts";
import { Notice } from "../ui/controls.tsx";
import { useDetail } from "../ui/detail.ts";
import type { Controls } from "./Dock.tsx";
import { CopyCommand } from "./RunTools.tsx";

export default function Handoff({
  board,
  controller,
  itemId,
  at,
}: Controls & { board: Board; at?: string | undefined }) {
  const [saved] = useState(() => controller.cached?.({ kind: "takeover", id: itemId })?.value);
  const live = useDetail(controller, "takeover", itemId, board.asOf, saved !== undefined);
  const handoff = live === undefined ? saved : live;
  const details = handoff?.details;
  const actor = details?.actor ?? board.takeoverActors?.[itemId];
  const when = details?.at ?? at;
  const folders = details?.folders ?? handoff?.folders;
  const pull = details?.pullRequest;
  return (
    <section className="surface pad stack lines" aria-label="Takeover handoff">
      <h2>Handoff</h2>
      {actor && <span>Taken over by {actor.kind === "owner" ? "the owner" : <bdi>{actor.name}</bdi>}</span>}
      {when && <time dateTime={when}>{clock(when)}</time>}
      {!details && !!folders?.length && <span>The factory did not include the branch in this handoff.</span>}
      {details?.branch && (
        <span>
          Branch <code>{details.branch}</code>
        </span>
      )}
      {pull?.variant === "known" && (
        <PullRequest
          pullRequest={{ label: `#${pull.number}`, ...(pull.url?.startsWith("https://") && { url: pull.url }) }}
        />
      )}
      {handoff === undefined || handoff?.waiting ? (
        <Notice>Waiting for handoff details…</Notice>
      ) : !folders?.length ? (
        <Notice>
          {details
            ? "No kept folder is available."
            : "The takeover details are unavailable here. Inspect the item in the terminal for any kept work."}
        </Notice>
      ) : (
        folders.map(({ path, until, resumeCommand, copyPath }) => (
          <div className="stack" key={path}>
            <span>Folder kept until {clock(until)}</span>
            <div className="row wrap">
              <code>{path}</code>
              {copyPath === false ? (
                <span>This folder path can’t be copied without changing it.</span>
              ) : (
                <CopyCommand command={path} name="folder" />
              )}
            </div>
            {resumeCommand && (
              <div className="row wrap">
                <code>{resumeCommand}</code>
                <CopyCommand command={resumeCommand} name="resume command" />
              </div>
            )}
          </div>
        ))
      )}
    </section>
  );
}
