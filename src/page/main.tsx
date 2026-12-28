import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "./board.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { attachBrowser, createBoardController } from "./controller.ts";
import { liveSource } from "./live-source.ts";
import { createProjectsStore } from "./projects-store.ts";

const source = liveSource();
const controller = createBoardController(source);
attachBrowser(controller);
const projects = createProjectsStore(source, controller.refusedElsewhere);

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <App controller={controller} projects={projects} />
    </StrictMode>,
  );
