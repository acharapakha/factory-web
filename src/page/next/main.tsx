import "./ui/theme.css";
import "./shell/layout.css";
import "./overview/work.css";
import { StrictMode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { cachedSource } from "../cache.ts";
import { createBoardController } from "../controller.ts";
import { liveSource } from "../live-source.ts";
import { createProjectsStore } from "../projects-store.ts";
import { App, prepareView } from "./App.tsx";
import { onOpened } from "./opened.ts";
import { followDrafts, words } from "./words.ts";

const named = () => new URLSearchParams(location.search).get("project");
const source = cachedSource(liveSource(), named(), (problem) => shown.controller.refused(problem));

/** Everything of the project that the page shows. Another project gets its own, and only the cache outlives them. */
function begin() {
  const controller = createBoardController(source);
  const projects = createProjectsStore(source, controller);
  const stopDrafts = followDrafts(controller);
  return {
    controller,
    projects,
    end() {
      stopDrafts();
      projects.run("off");
      controller.stop();
    },
  };
}
let shown = begin();
let root: Root | undefined;

function visibility() {
  shown.controller.setVisible(!document.hidden);
  shown.projects.setVisible(!document.hidden);
}
document.addEventListener("visibilitychange", visibility);
window.addEventListener("pageshow", () => shown.controller.refreshClock());

async function run(view: typeof shown) {
  visibility();
  view.controller.start();
  view.projects.run("page", view.controller.getSnapshot().connection.state === "loading");
  // A failed chunk is reported by the view's error boundary.
  await prepareView(view.controller).catch(() => undefined);
}

function render() {
  const { controller, projects } = shown;
  root?.render(
    <StrictMode>
      <App key={location.search} controller={controller} projects={projects} />
    </StrictMode>,
  );
}

async function start() {
  await run(shown);
  const element = document.getElementById("root");
  if (!element) return;
  root = createRoot(element);
  render();
  onOpened(() => {
    // Nothing of the last project asks or answers any more, and its view is gone before it could draw again.
    shown.end();
    source.open(named());
    shown = begin();
    void run(shown);
    flushSync(render);
    scrollTo(0, 0);
  });
}
void Promise.resolve(
  source.prepareOffline?.(() => ({
    draft: words.hasText(),
    sent: shown.controller.getSnapshot().sent,
    projects: shown.projects.getSnapshot(),
  })),
).then(start);
