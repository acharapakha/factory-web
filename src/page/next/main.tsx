import "./ui/theme.css";
import "./shell/layout.css";
import "./overview/work.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBoardController } from "../controller.ts";
import { liveSource } from "../live-source.ts";
import { createProjectsStore } from "../projects-store.ts";
import { App } from "./App.tsx";
import { followDrafts } from "./words.ts";

const source = liveSource();
const controller = createBoardController(source, undefined, (id, problem) => projects.refuse(id, problem));
const projects = createProjectsStore(source, controller);

function visibility() {
  controller.setVisible(!document.hidden);
  projects.setVisible(!document.hidden);
}
visibility();
document.addEventListener("visibilitychange", visibility);
window.addEventListener("pageshow", controller.refreshClock);
followDrafts(controller);
controller.start();
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App controller={controller} projects={projects} />
    </StrictMode>,
  );
