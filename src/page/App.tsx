import { Banner } from "@astryxdesign/core/Banner";
import { Button } from "@astryxdesign/core/Button";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Board } from "../reads.ts";
import { ActsProvider, CardActions, Outcomes } from "./Actions.tsx";
import { Saying } from "./Checkpoints.tsx";
import type { Asked, BoardController, BoardSnapshot, QueueState, Told, Used } from "./controller.ts";
import { ItemPage } from "./ItemPage.tsx";
import { isId } from "./ids.ts";
import { NumbersPage } from "./NumbersPage.tsx";
import { ProjectName, ProjectsPage, useProject, useProjects } from "./ProjectsPage.tsx";
import { CriticalWord, focusLinkTo, Heading, itemLink, PROBLEMS, PullRequest, Since, StateWord } from "./parts.tsx";
import { closedText } from "./project-words.ts";
import type { ProjectsStore } from "./projects-store.ts";
import { Queue } from "./Queue.tsx";
import { openElsewhere, othersText, ticketsToDo } from "./queue-view.ts";
import { SignIn } from "./SignIn.tsx";
import type { Problem } from "./source.ts";
import { ThemeSwitch } from "./ThemeSwitch.tsx";
import { PathBar } from "./TicketPath.tsx";
import { type ApprovalCard, age, type Card, clock, isFresh, sameDay, viewOf, waiting } from "./view.ts";

/** Who fell silent. The board's own server can be off while the factory runs. */
const STOPPED: Partial<Record<Problem, string>> = {
  offline: "The board stopped answering. ",
  no_answer: "The factory stopped answering. ",
};

/** How old the work is. That an agent is alive can't be seen here, only when the item went a step on. */
function Lasts({ card: { startedAt, at }, now }: { readonly card: Card; readonly now: number }) {
  return (
    <p className="since">
      Started <time dateTime={startedAt}>{age(startedAt, now)}</time>, last step{" "}
      {at === undefined ? "unknown when" : <time dateTime={at}>{age(at, now)}</time>}
    </p>
  );
}

interface ItemCardProps {
  readonly card: Card;
  readonly ended?: boolean;
  /** Whether its buttons stand on it. What has ended or goes on by itself has them on its own page. */
  readonly acts?: boolean;
  readonly now: number;
}
function ItemCard({ card, ended, acts, now }: ItemCardProps) {
  return (
    <li className="card" data-state={card.state}>
      <StateWord state={card.state} />
      <Heading {...card} />
      <p>{card.says}</p>
      {card.next && <p>Next: {card.next}</p>}
      {card.note && <p>{card.note}</p>}
      {ended ? <Since word="Ended" at={card.at} now={now} /> : <Lasts card={card} now={now} />}
      <PullRequest {...card} />
      {acts && card.asks && (
        <div className="acts">
          <Button label={`Read the question of ${card.ticket}`} variant="primary" href={itemLink(card.itemId)}>
            Read the question
          </Button>
        </div>
      )}
      {acts && <CardActions card={card} />}
      <Outcomes about={card.itemId} />
      {acts !== undefined && <Outcomes about={card.ticket} />}
      {card.saying !== undefined && <Saying text={card.saying} />}
      {card.path && <PathBar path={card.path} now={now} />}
    </li>
  );
}

interface ApprovalProps {
  readonly approval: ApprovalCard;
  readonly now: number;
}
function Approval({ approval, now }: ApprovalProps) {
  const { card, title, critical, createdAt, itemId } = approval;
  const state = card?.state ?? "needs_you";
  return (
    <li className="card" data-state={state}>
      <StateWord state={state} />
      {card ? <Heading {...card} /> : <Heading itemId={itemId} ticket={itemId ?? "Unknown item"} />}
      {card?.state === "stuck" && <p>{card.says}</p>}
      <p>{title}</p>
      <CriticalWord critical={critical} />
      <Since word="Asked" at={createdAt} now={now} />
      <PullRequest {...card} />
      {itemId === undefined ? (
        <p>It belongs to no ticket, so the board can't show what it would change. Decide it in the terminal.</p>
      ) : (
        <div className="acts">
          <Button label={`Review and decide ${card?.ticket ?? itemId}`} variant="primary" href={itemLink(itemId)}>
            Review and decide
          </Button>
        </div>
      )}
      {card?.path && <PathBar path={card.path} now={now} />}
    </li>
  );
}

interface GroupProps {
  readonly title: string;
  readonly says?: string;
  readonly none: string;
  readonly cards: readonly Card[];
  readonly acts?: boolean;
  readonly now: number;
}
function Group({ title, says, none, cards, acts = false, now }: GroupProps) {
  return (
    <section>
      <h2>
        {title} <span className="count">{cards.length}</span>
      </h2>
      {says !== undefined && <p>{says}</p>}
      {cards.length === 0 ? (
        <p className="quiet">{none}</p>
      ) : (
        <ul className="cards">
          {cards.map((card) => (
            <ItemCard key={card.itemId} card={card} ended={card.state === "failed"} acts={acts} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** What ended today. It is said only when the end of each is known. */
function today(cards: readonly Card[], now: number): string | undefined {
  if (cards.some(({ at }) => at === undefined)) return undefined;
  const count = (state: Card["state"]) =>
    cards.filter((card) => card.state === state && card.at !== undefined && sameDay(card.at, now)).length;
  const cancelled = count("cancelled");
  return `Today: ${count("delivered")} delivered, ${count("failed")} failed${cancelled > 0 ? `, ${cancelled} cancelled` : ""}`;
}

interface EndedProps {
  readonly cards: readonly Card[];
  /** Today's failures that stand in a group of their own. */
  readonly failed: readonly Card[];
  /** How many tickets were looked at, when there are more. */
  readonly among: number | undefined;
  readonly now: number;
}
function Ended({ cards, failed, among, now }: EndedProps) {
  const said = today([...cards, ...failed], now);
  const summary = said !== undefined && (
    <span>
      {said}
      {among !== undefined && ` (of the ${among} started last)`}
    </span>
  );
  if (cards.length === 0) return failed.length > 0 ? <p>{summary}</p> : null;
  return (
    <details>
      <summary>
        <span className="endedWord">Ended</span>
        {(["failed", "delivered", "cancelled"] as const).map((state) => {
          const count = cards.filter((card) => card.state === state).length;
          return count > 0 && <StateWord key={state} state={state} count={count} />;
        })}
        {summary}
      </summary>
      <ul className="cards">
        {cards.map((card) => (
          <ItemCard key={card.itemId} card={card} ended now={now} />
        ))}
      </ul>
    </details>
  );
}

/** Steps outside the factory, and what nobody can say about them or about an agent's questions. */
function Others({ board: { steps, questions } }: { readonly board: Board }) {
  const unread = [...(questions ? [] : ["an agent has a question"]), ...(steps ? [] : ["a step waits for you"])];
  return (
    <>
      {steps && steps.length > 0 && (
        <section>
          <h2>
            Steps that only you can do <span className="count">{steps.length}</span>
          </h2>
          <ul className="points">
            {steps.map(({ stepId, goal }) => (
              <li key={stepId}>{goal}</li>
            ))}
          </ul>
          <p>Do each one where it belongs, then report it in the terminal. The board can't take the report yet.</p>
        </section>
      )}
      {unread.length > 0 && <p className="quiet">It can't be read at the moment whether {unread.join(" or ")}.</p>}
    </>
  );
}

/** Whether something waits for the owner. "Nothing" is said only when all of it was read just now. */
function Approvals({
  board,
  open,
  fresh,
  now,
}: {
  board: Board;
  open: readonly ApprovalCard[];
  fresh: boolean;
  now: number;
}) {
  const { approvals, allApprovals } = board;
  const known = approvals !== null && allApprovals;
  const note = known
    ? open.length > 0
      ? undefined
      : fresh
        ? "No approval waits for you."
        : "None was waiting then. Whether one waits now is unknown."
    : approvals === null
      ? "Unknown: the inbox can't be read, so an approval may be waiting."
      : "The inbox was not read to its end, so more may be waiting.";
  return (
    <section>
      <h2>
        Waits for your approval{" "}
        <span className="count">{known ? open.length : open.length > 0 ? `${open.length}+` : "?"}</span>
      </h2>
      {open.length > 0 && (
        <ul className="cards wide">
          {open.map((approval) => (
            <Approval key={approval.approvalId} approval={approval} now={now} />
          ))}
        </ul>
      )}
      {note !== undefined && <p className={known ? "quiet" : "problem"}>{note}</p>}
    </section>
  );
}

function BoardPage({
  board,
  queue,
  onRefreshQueue,
  fresh,
  now: live,
}: {
  readonly board: Board;
  readonly queue: QueueState;
  readonly onRefreshQueue: () => void;
  readonly fresh: boolean;
  readonly now: number;
}) {
  const toDo = ticketsToDo(queue, { projectId: board.projectId, fresh, now: live });
  const { approvals, look, failed, underWay, unknown, ended, now } = viewOf(board, live, fresh, toDo);
  const elsewhere = openElsewhere(board) ?? 0;
  /** A ticket that is open without being here can be under way or need the owner, too. */
  const none = (what: string) =>
    elsewhere === 0
      ? undefined
      : `None of the tickets here ${what}, but ${elsewhere === 1 ? "one more is" : `${elsewhere} more are`} open.`;
  const asks = board.questions ? " or has a question" : "";
  const need = approvals.length + look.length + (board.steps?.length ?? 0);
  // As long as something of it isn't read to its end, there can be more.
  const needed =
    board.allApprovals && board.questions && board.steps && elsewhere === 0
      ? String(need)
      : need > 0
        ? `${need}+`
        : "?";
  useEffect(() => {
    document.title = `${needed === "0" ? "" : `(${needed}) `}Factory board`;
  }, [needed]);
  return (
    <>
      <Approvals board={board} open={approvals} fresh={fresh} now={now} />
      <Others board={board} />
      {board.items.length === 0 && !board.older && elsewhere === 0 ? (
        <p className="quiet">No ticket of this project was started yet.</p>
      ) : (
        <>
          <Group
            title="Needs you for something else"
            none={none(`is stuck${asks}`) ?? `No ticket is stuck${asks}.`}
            cards={look}
            acts={fresh}
            now={now}
          />
          {failed.length > 0 && (
            <Group
              title="Failed today"
              says="Nothing waits for you here. Each of these attempts has ended; the factory doesn't try again by itself."
              none=""
              cards={failed}
              acts={fresh}
              now={now}
            />
          )}
          <Group title="Under way" none={none("is under way") ?? "Nothing is under way."} cards={underWay} now={now} />
        </>
      )}
      {unknown.length > 0 && <Group title="State unknown" none="" cards={unknown} now={now} />}
      <Queue board={board} queue={queue} onRefresh={onRefreshQueue} fresh={fresh} now={live} />
      <Ended cards={ended} failed={failed} among={board.older ? board.items.length : undefined} now={now} />
      {board.older && (
        <section>
          <p className="quiet">
            Here are only the {board.items.length} tickets that were started last.{othersText(board, fresh)}
          </p>
        </section>
      )}
    </>
  );
}

/** Reserve the actual height of the sticky notice for keyboard focus and links into the page. */
function measureNotice(notice: HTMLDivElement | null) {
  if (!notice) return;
  const root = document.documentElement.style;
  const measure = () => root.setProperty("--notice-height", `${notice.getBoundingClientRect().height}px`);
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(notice, { box: "border-box" });
  return () => {
    observer.disconnect();
    root.removeProperty("--notice-height");
  };
}

interface ShownProps {
  readonly projects: ProjectsStore;
  readonly projectsOpen: boolean;
  readonly signOut: BoardController["signOut"];
  readonly board: Board;
  readonly problem: Problem | undefined;
  readonly itemId: string | undefined;
  readonly approvals: Readonly<Record<string, Asked>>;
  readonly usage: Used;
  readonly review: BoardSnapshot["review"];
  readonly checkpoints: BoardSnapshot["checkpoints"];
  readonly live: BoardSnapshot["live"];
  readonly numbers: BoardSnapshot["numbers"];
  readonly queue: QueueState;
  readonly onRefreshQueue: () => void;
  readonly told: Told;
  readonly showWhole: BoardController["showWhole"];
  readonly now: number;
}
function SignOut({ signOut }: { readonly signOut: BoardController["signOut"] }) {
  const [leaving, setLeaving] = useState<"idle" | "sending" | "failed">("idle");
  async function leave() {
    setLeaving("sending");
    if (!(await signOut())) setLeaving("failed");
  }
  return (
    <>
      <Button label="Sign out" onClick={leave} isLoading={leaving === "sending"} />
      {leaving === "failed" && <p role="alert">Couldn’t confirm sign-out. Try again.</p>}
    </>
  );
}

function Shown({
  projects,
  projectsOpen,
  board: given,
  problem,
  itemId,
  approvals,
  usage,
  told,
  showWhole,
  review,
  checkpoints,
  live,
  numbers,
  queue,
  onRefreshQueue,
  now,
  signOut,
}: ShownProps) {
  const row = useProject(projects, given.projectId);
  const closed = closedText(row);
  const board = closed === undefined ? given : { ...given, closed };
  const fresh = isFresh({ board, problem }, now);
  const open = waiting(board).length;
  // Whoever comes back to the board goes on where they left it.
  const left = useRef(itemId);
  useEffect(() => {
    if (itemId === undefined && left.current !== undefined) focusLinkTo(left.current);
    left.current = itemId;
  }, [itemId]);
  // Whoever closes the list of projects goes on at the link that opened it. The page of an item takes the focus itself.
  const wasOpen = useRef(projectsOpen);
  const toProjects = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (wasOpen.current && !projectsOpen && itemId === undefined) toProjects.current?.focus();
    wasOpen.current = projectsOpen;
  }, [projectsOpen, itemId]);
  const Name = itemId === undefined && numbers.state === "closed" && !projectsOpen ? "h1" : "p";
  return (
    <>
      {/* It stays on the page, so that a screen reader says each new number. */}
      <p role="status" className="spoken">
        {board.approvals && board.allApprovals
          ? `${open} ${open === 1 ? "approval waits" : "approvals wait"} for you`
          : "It is unknown how many approvals wait for you"}
      </p>
      <header>
        <Name className="name">Factory board</Name>
        <ProjectName row={row} projectId={board.projectId} />
        {/* The list of projects says itself how old it is. */}
        {!projectsOpen && (
          <>
            <p className={fresh ? "quiet" : "problem"}>
              As of <time dateTime={board.asOf}>{clock(board.asOf)}</time>
            </p>
            <a ref={toProjects} href="#/projects">
              All projects
            </a>
          </>
        )}
        {numbers.state === "closed" && <a href="#/numbers">Numbers</a>}
        <ThemeSwitch />
        <SignOut signOut={signOut} />
      </header>
      <main>
        {!fresh && !projectsOpen && (
          <Banner
            ref={measureNotice}
            className="old"
            status="warning"
            title={`${problem === undefined ? "" : (STOPPED[problem] ?? "")}This is how it was at ${clock(board.asOf)}.`}
            description={problem === undefined ? "The board asks again." : PROBLEMS[problem]}
          />
        )}
        {projectsOpen ? (
          <ProjectsPage projects={projects} shown={board.projectId} now={now} />
        ) : numbers.state !== "closed" ? (
          <NumbersPage counted={numbers} board={board} now={now} />
        ) : itemId === undefined ? (
          <BoardPage board={board} queue={queue} onRefreshQueue={onRefreshQueue} fresh={fresh} now={now} />
        ) : !isId(itemId) ? (
          <>
            <a href="#/">Back to the board</a>
            <h1>This address names no item</h1>
          </>
        ) : (
          <ItemPage
            key={itemId}
            itemId={itemId}
            board={board}
            approvals={approvals}
            usage={usage}
            told={told}
            showWhole={showWhole}
            review={review}
            checkpoints={checkpoints}
            live={live}
            fresh={fresh}
            now={now}
          />
        )}
      </main>
    </>
  );
}

const Alone = ({ children }: { readonly children: ReactNode }) => (
  <main className="alone">
    <h1>Factory board</h1>
    {children}
  </main>
);

interface AppProps {
  readonly controller: BoardController;
  readonly projects: ProjectsStore;
}
export function App({ controller, projects }: AppProps) {
  const { connection, now, itemId, approvals, usage, review, checkpoints, live, numbers, told, sent, queue } =
    useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const projectsOpen = useProjects(
    projects,
    connection.state === "shown" || (connection.state === "failed" && connection.problem !== "login_refused"),
  );
  // Another project may well answer, and the list says how each one stands.
  const onlyProjects = projectsOpen && connection.state === "failed" && connection.problem !== "login_refused";
  useEffect(() => {
    if (connection.state !== "shown" && !onlyProjects) document.title = "Factory board";
  }, [connection.state, onlyProjects]);
  switch (connection.state) {
    case "loading":
      return (
        <Alone>
          <p role="status">Asking the factory…</p>
        </Alone>
      );
    case "signed_out":
      return <SignIn signIn={controller.signIn} ended={connection.ended === true} />;
    case "failed":
      if (onlyProjects)
        return (
          <>
            <header>
              <p className="name">Factory board</p>
              <ThemeSwitch />
              <SignOut signOut={controller.signOut} />
            </header>
            <main>
              <ProjectsPage projects={projects} now={now} />
            </main>
          </>
        );
      return (
        <Alone>
          <Banner
            role="alert"
            status="warning"
            title={connection.problem === "no_project" ? "No such project" : "The state of the factory is unknown"}
            description={PROBLEMS[connection.problem]}
          />
          {connection.problem === "login_refused" ? (
            <SignOut signOut={controller.signOut} />
          ) : (
            <>
              <Button label="Load the page again" onClick={() => location.reload()} />
              <a href="#/projects">All projects</a>
            </>
          )}
        </Alone>
      );
    case "shown":
      return (
        <ActsProvider controller={controller} sent={sent} now={now}>
          <Shown
            key={connection.board.projectId}
            projects={projects}
            projectsOpen={projectsOpen}
            signOut={controller.signOut}
            board={connection.board}
            problem={connection.problem}
            itemId={itemId}
            approvals={approvals}
            usage={usage}
            review={review}
            checkpoints={checkpoints}
            live={live}
            numbers={numbers}
            queue={queue}
            onRefreshQueue={controller.refreshQueue}
            told={told}
            showWhole={controller.showWhole}
            now={now}
          />
        </ActsProvider>
      );
  }
}
