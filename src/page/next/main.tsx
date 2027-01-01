import "./ui/theme.css";
import "./shell/layout.css";
import "./overview/work.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBoardController } from "../controller.ts";
import { liveSource } from "../live-source.ts";
import { createProjectsStore } from "../projects-store.ts";
import { App, prepareView } from "./App.tsx";
import { followDrafts, words } from "./words.ts";

const source = liveSource();
const controller = createBoardController(source);
const projects = createProjectsStore(source, controller);

function visibility() {
  controller.setVisible(!document.hidden);
  projects.setVisible(!document.hidden);
}
visibility();
document.addEventListener("visibilitychange", visibility);
window.addEventListener("pageshow", controller.refreshClock);
followDrafts(controller);
async function start() {
  controller.start();
  projects.run("page", controller.getSnapshot().connection.state === "loading");
  // A failed chunk is reported by the view's error boundary.
  await prepareView(controller).catch(() => undefined);
  const root = document.getElementById("root");
  if (root)
    createRoot(root).render(
      <StrictMode>
        <App controller={controller} projects={projects} />
      </StrictMode>,
    );
}
void Promise.resolve(
  source.prepareOffline?.(() => ({
    draft: words.hasText(),
    sent: controller.getSnapshot().sent,
    projects: projects.getSnapshot(),
  })),
).then(start);
