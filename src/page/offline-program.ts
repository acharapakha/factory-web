import type { BoardSnapshot } from "./controller.ts";
import type { ProjectsSnapshot } from "./projects-store.ts";

export interface OfflineActivity {
  readonly draft: boolean;
  readonly sent: BoardSnapshot["sent"];
  readonly projects: ProjectsSnapshot;
}

// Only the public program goes through the worker. Login and reads use the normal transport.
export function offlineProgram(activity: () => OfflineActivity) {
  const workers = navigator.serviceWorker;
  const build = document.documentElement.dataset.build;
  let registration: Promise<ServiceWorkerRegistration> | undefined;
  let update: ReturnType<typeof setInterval> | undefined;
  let reload: ReturnType<typeof setTimeout> | undefined;

  const edited = new Set<HTMLFormElement>();
  document.addEventListener("input", (event) => {
    const form = event.target instanceof Element && event.target.closest("form");
    if (form) edited.add(form);
  });
  function canReload() {
    for (const form of edited) if (!form.isConnected) edited.delete(form);
    if (document.hidden || edited.size || document.querySelector("dialog[open]:not(.ticket)")) return false;
    const {
      draft,
      sent,
      projects: { settings, adding, choosing, control },
    } = activity();
    return (
      !draft &&
      !Object.values(sent).some(({ outcome }) => outcome === "sending" || outcome.state === "unknown") &&
      !(settings && (!settings.outcome || ["unknown", "accepted"].includes(settings.outcome.state))) &&
      ![adding.state, choosing.state, control.state].some((state) => state === "sending" || state === "unknown")
    );
  }

  function check() {
    const worker = workers?.controller;
    if (!worker || !registration || !build) return;
    const channel = new MessageChannel();
    const timeout = setTimeout(() => channel.port1.close(), 1000);
    channel.port1.onmessage = ({ data }) => {
      clearTimeout(timeout);
      channel.port1.close();
      if (typeof data !== "string" || data === build || worker !== workers.controller || !registration) return;
      clearTimeout(reload);
      function whenQuiet() {
        if (!registration) return;
        if (canReload()) location.reload();
        else reload = setTimeout(whenQuiet, 1000);
      }
      reload = setTimeout(whenQuiet, 1000);
    };
    worker.postMessage("board-build", [channel.port2]);
  }

  return {
    start() {
      if (!workers || !build || registration) return;
      workers.addEventListener("controllerchange", check);
      registration = workers.register("/board-worker.js", { updateViaCache: "none" });
      void registration.then(check, () => {
        // An unavailable worker leaves the board using the network.
        registration = undefined;
      });
      update = setInterval(() => {
        if (!document.hidden) void registration?.then((worker) => worker.update()).catch(() => undefined);
      }, 15_000);
    },
    async clear() {
      clearInterval(update);
      clearTimeout(reload);
      workers?.removeEventListener("controllerchange", check);
      try {
        await registration?.catch(() => undefined);
        const installed = await workers?.getRegistration("/");
        await installed?.unregister();
        // Wait for installation to settle before clearing the files it might still be writing.
        const installing = installed?.installing;
        if (installing?.state === "installing")
          await new Promise<void>((done) => {
            function settled() {
              if (installing?.state === "installing") return;
              installing?.removeEventListener("statechange", settled);
              done();
            }
            installing.addEventListener("statechange", settled);
            settled();
          });
        for (const name of (await window.caches?.keys()) ?? [])
          if (name.startsWith("board-program-")) await caches.delete(name);
      } catch {
        // Storage or service workers can be disabled. The session itself has still ended.
      } finally {
        registration = undefined;
      }
    },
  };
}
