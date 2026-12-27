// The steps that the agents of a ticket told, in their own words.
import { Fragment } from "react";
import type { CheckpointsRead } from "./checkpoint-reads.ts";
import { checkpointsOf, type Visit } from "./checkpoints.ts";
import { age, clock } from "./view.ts";
import "./checkpoints.css";

const Time = ({ at }: { readonly at: string }) => <time dateTime={at}>{clock(at)}</time>;
/** Text of an agent. Its letters can run the other way, and must not move ours. */
const Words = ({ children }: { readonly children: string }) => <bdi>“{children}”</bdi>;

function Head({ visit: { name, startedAt, endedAt, steps } }: { readonly visit: Visit }) {
  return (
    <>
      <strong>{name}</strong>
      <span className="toldWhen">
        {startedAt && (
          <>
            from <Time at={startedAt} />{" "}
          </>
        )}
        {endedAt && (
          <>
            to <Time at={endedAt} />
          </>
        )}
      </span>
      <span className="toldWhen">{steps.length === 1 ? "1 step" : `${steps.length} steps`}</span>
    </>
  );
}

interface StepsProps {
  readonly steps: Visit["steps"];
  /** What the newest one is. Absent in an earlier visit. */
  readonly newest?: { readonly word: string; readonly present: boolean; readonly now: number };
}
function Steps({ steps, newest }: StepsProps) {
  return (
    <ol className="told">
      {steps.map(({ runId, number, recordedAt, step: { now, next = [] } }, index) => {
        const last = index === steps.length - 1 ? newest : undefined;
        return (
          <li
            key={`${runId} ${number}`}
            data-told={last?.present ? "now" : undefined}
            aria-current={last?.present ? "step" : undefined}
          >
            <span className="toldWhen">
              <Time at={recordedAt} />
              {last && Date.parse(recordedAt) <= last.now && `, ${age(recordedAt, last.now)}`}
            </span>
            <div>
              {last && <strong className="toldWord">{last.word}: </strong>}
              <Words>{now}</Words>
              {!last && next.length > 0 && (
                <p className="toldWhen">
                  Expected next:{" "}
                  {next.map((text, place) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the texts never change places
                    <Fragment key={place}>
                      {place > 0 && ", "}
                      <Words>{text}</Words>
                    </Fragment>
                  ))}
                </p>
              )}
              {last && next.length > 0 && (
                <div className="toldNext">
                  <p>{last.present ? "The agent expects next:" : "The agent expected next:"}</p>
                  <ul>
                    {next.map((text, place) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the texts never change places
                      <li key={place}>
                        <Words>{text}</Words>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface Props {
  readonly read: CheckpointsRead;
  /** The run at work, while that is known. */
  readonly run: string | undefined;
  readonly now: number;
}
export function Checkpoints({ read, run, now }: Props) {
  const view = checkpointsOf(read, run);
  if (!view) return null;
  const { last, old } = view;
  const none = !last?.steps.length && view.earlier.every(({ steps }) => steps.length === 0);
  const earlier = none ? [] : view.earlier;
  return (
    <section>
      <h2>Steps in the agent's own words</h2>
      {old && <p>This is how it was when the factory last answered.</p>}
      {!none && (
        <p className="quiet">The agent says this about its own work. It doesn't prove that anything is done.</p>
      )}
      {earlier.map((visit) =>
        visit.steps.length > 0 ? (
          <details key={visit.key}>
            <summary>
              <Head visit={visit} />
            </summary>
            <Steps steps={visit.steps} />
          </details>
        ) : (
          <p key={visit.key} className="toldHead">
            <Head visit={visit} />
          </p>
        ),
      )}
      {last && last.steps.length > 0 ? (
        <>
          <p className="toldHead">
            <Head visit={last} />
          </p>
          <Steps steps={last.steps} newest={{ word: view.now ? "Now" : "Last said", present: view.now, now }} />
        </>
      ) : (
        <p>{last && !none ? `${last.name}: the agent has told no step.` : "The agent has told no step."}</p>
      )}
    </section>
  );
}

/** One line on a ticket's card. All of it stands on the ticket's page. */
export const Saying = ({ text }: { readonly text: string }) => (
  <p className="saying">
    The agent says: <Words>{text}</Words>
  </p>
);
