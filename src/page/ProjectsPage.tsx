// All projects of the factory: how each one stands, and the way to its board.

import * as words from "@acharapakha/factory-client/words";
import { Button } from "@astryxdesign/core/Button";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { ProjectList, ProjectRow } from "../projects.ts";
import { PROBLEMS, Warning } from "./parts.tsx";
import { canOpen, HOSTS, isComing, markOf, refusedChanges, shownRows } from "./project-words.ts";
import type { ProjectsStore } from "./projects-store.ts";
import { clock } from "./view.ts";
import "./projects.css";

const HASH = "#/projects";
/** The list is asked for every few seconds, so one of this age has missed several answers. */
const OLD_MS = 60_000;
const onHash = (listener: () => void) => {
  addEventListener("hashchange", listener);
  return () => removeEventListener("hashchange", listener);
};

/** Keeps the list up to date while somebody is signed in, and tells whether its page is open. */
export function useProjects(projects: ProjectsStore, signedIn: boolean): boolean {
  const open = useSyncExternalStore(onHash, () => location.hash === HASH);
  const mode = !signedIn ? "off" : open ? "page" : "name";
  useEffect(() => projects.run(mode), [projects, mode]);
  useEffect(() => {
    const seen = () => projects.setVisible(!document.hidden);
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  }, [projects]);
  return open;
}

/** What the list says of a project. Absent until it is read. */
export function useProject(projects: ProjectsStore, projectId: string): ProjectRow | undefined {
  const { list } = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  return list?.state === "listed" ? list.rows.find((each) => each.projectId === projectId) : undefined;
}

interface NameProps {
  readonly row: ProjectRow | undefined;
  readonly projectId: string;
}
/** The project that the page shows, by the ID until its name is known. */
export function ProjectName({ row, projectId }: NameProps) {
  return <p>Project {row ? <strong className="projectName">{row.name}</strong> : <code>{projectId}</code>}</p>;
}

/** A page of its own: the browser ends this one with all its reads and presses before it shows the other project. */
const pageOf = (projectId: string) => `/?project=${encodeURIComponent(projectId)}#/`;

interface CardProps {
  readonly row: ProjectRow;
  readonly list: Extract<ProjectList, { readonly state: "listed" }>;
  readonly isShown: boolean;
}
function ProjectCard({ row, list, isShown }: CardProps) {
  const { name, projectId, repository, linearTeam, state } = row;
  return (
    <li className="project">
      <h2>{name}</h2>
      {/* It stays, so that a screen reader says each new state. */}
      <div role="status">
        <span className="stateWord" data-state={markOf(row)}>
          {words.projectLook(state)}
        </span>
        <p>{words.projectText(row, list.closedBecause)}</p>
      </div>
      {isComing(row) && <p>{HOSTS}</p>}
      {repository !== undefined && linearTeam !== undefined && (
        <p className="quiet">
          {repository}, Linear team {linearTeam}
        </p>
      )}
      {/* It stays, so that a screen reader says a refusal that arrives later. */}
      <div role="status" className="outcomes">
        {refusedChanges(list, row).map((change) => (
          <Warning key={`${change.requestId} ${change.since}`}>
            <strong>A change was refused.</strong> {words.projectText(change, list.closedBecause)}
          </Warning>
        ))}
      </div>
      {isShown && <p className="quiet">The board shows this project.</p>}
      <div className="acts">
        {projectId !== undefined && canOpen(row) && !isShown && (
          <Button label={`Open ${name}`} href={pageOf(projectId)} variant="primary">
            Open
          </Button>
        )}
      </div>
    </li>
  );
}

interface PageProps {
  readonly projects: ProjectsStore;
  /** Absent while the board of the project in the address can't be shown. */
  readonly shown?: string;
  readonly now: number;
}
export function ProjectsPage({ projects, shown, now }: PageProps) {
  const { list, at, problem } = useSyncExternalStore(projects.subscribe, projects.getSnapshot);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = "Projects · Factory board";
    scrollTo(0, 0);
    heading.current?.focus();
  }, []);
  const old = problem !== undefined || (at !== undefined && now - Date.parse(at) > OLD_MS);
  return (
    <>
      {shown !== undefined && <a href="#/">Back to the board</a>}
      <h1 ref={heading} tabIndex={-1}>
        Projects
      </h1>
      <div role="status" className="outcomes">
        {!list && <p>{problem ? PROBLEMS[problem] : "Asking the factory…"}</p>}
        {list && old && at !== undefined && (
          <Warning>
            <strong>Old answer.</strong> This is how it was at {clock(at)}. {problem && PROBLEMS[problem]}
          </Warning>
        )}
        {list?.state === "older" && <Warning>{words.OLDER_FACTORY}</Warning>}
        {list?.state === "not_for_login" && <Warning>{words.PROJECTS_FOR_OWNER}</Warning>}
      </div>
      {list?.state === "older" && (
        <ul className="projects">
          {list.projectIds.map((projectId) => (
            <li key={projectId} className="project">
              <h2>
                <code>{projectId}</code>
              </h2>
              {projectId === shown ? (
                <p className="quiet">The board shows this project.</p>
              ) : (
                <div className="acts">
                  <Button label={`Open ${projectId}`} href={pageOf(projectId)} variant="primary">
                    Open
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {list?.state === "listed" && list.rows.length === 0 && <p>No project yet.</p>}
      {list?.state === "listed" && (
        <ul className="projects">
          {shownRows(list).map((row, index) => (
            <ProjectCard
              key={row.projectId ?? row.requestId ?? `${row.name} ${row.since} ${index}`}
              row={row}
              list={list}
              isShown={row.projectId !== undefined && row.projectId === shown}
            />
          ))}
        </ul>
      )}
    </>
  );
}
