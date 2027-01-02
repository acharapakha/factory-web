"use strict";
const $ = (q, root = document) => root.querySelector(q);
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
const clone = structuredClone;
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const icon = (id, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[id]}"/></svg>`;
Object.assign(paths, {
  plus: "M5 12h14M12 5v14",
  moon: "M20 15a9 9 0 0 1-11-11 9 9 0 1 0 11 11Z",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
});
const names = {
  models: "Models and effort",
  starts: "Ticket starts",
  environment: "Environment",
  tracker: "Tracker and work",
  instructions: "Instructions and skills",
  setup: "Project details",
  lifecycle: "Pause or archive",
};
const scenarios = {
  Project: [
    "project",
    "Current settings",
    "expanded",
    "All sections open",
    "loading",
    "First load",
    "refreshing",
    "Refreshing",
    "offline",
    "Offline",
    "unknown",
    "Unknown values",
    "legacy",
    "Older factory",
    "readonly",
    "Read only",
    "missing",
    "Project not found",
  ],
  "Models and effort": [
    "long",
    "Long list",
    "limit",
    "Quota used up",
    "fallback",
    "Effort adjusted",
    "one",
    "One model",
    "gone",
    "Missing model",
    "unreadable",
    "List unavailable",
    "waiting",
    "Waiting to apply",
    "roles",
    "Missing reviewer",
  ],
  Environment: [
    "empty",
    "Nothing set",
    "unbuilt",
    "Preparing setup",
    "building",
    "Building",
    "proposal",
    "Review setup",
    "approved",
    "Approved",
    "ready",
    "Ready",
    "failed",
    "Build failed",
    "advanced",
    "Source and commands",
    "machine",
    "On this Mac",
    "preview",
    "Preview Mac choice",
    "confirm",
    "Confirm Mac access",
    "switched",
    "Mac selected",
    "code",
    "Approval code on",
    "platform",
    "Not a Mac",
    "expired",
    "Review expired",
    "decline",
    "Decline setup",
    "declined",
    "Setup removed",
  ],
  Editing: [
    "dirty",
    "Unsaved",
    "leave",
    "Leaving with edits",
    "teams",
    "Known teams",
    "team-error",
    "Missing team names",
    "saving",
    "Saving",
    "saved",
    "Saved",
    "refused",
    "Refused",
    "conflict",
    "Changed elsewhere",
    "uncertain",
    "Outcome unknown",
    "next",
    "Pending team change",
    "sync-error",
    "Sync failed",
  ],
  "Project state": [
    "pause",
    "Pause confirmation",
    "open",
    "Open tickets",
    "archive",
    "Archive requirements",
    "paused",
    "Paused",
    "resume",
    "Start confirmation",
    "archived",
    "Archived",
    "down",
    "Stopped unexpectedly",
  ],
};
const addresses = { project: "project" };
for (const [group, list] of Object.entries(scenarios))
  for (let i = 0; i < list.length; i += 2)
    addresses[list[i]] =
      { "Models and effort": "models", Environment: "environment", Editing: "tracker", "Project state": "lifecycle" }[
        group
      ] || "project";
const urlFor = (id = "project", sample = state.sample) =>
  "#" + id + (sample === "project" ? "" : "/" + sample) + (light ? "?theme=light" : "");
const btn = (action, text, classes = "", attrs = "") =>
  `<button type="button" class="${classes}" data-do="${action}" ${attrs}>${text}</button>`;
const square = (action, text, glyph, attrs = "") =>
  btn(action, icon(glyph, 17), "plain square", `aria-label="${esc(text)}" title="${esc(text)}" ${attrs}`);
const pill = (text, tone = "") => `<span class="pill ${tone}"><i></i>${text}</span>`;
const note = (title, body, action = "", tone = "") =>
  `<div class="notice ${tone}" role="status" tabindex="-1"><div><strong>${title}</strong>${body ? `<p>${body}</p>` : ""}</div>${action}</div>`;
const labels = {
  ticket_with_review: "With agent review",
  ticket_without_validation: "Without agent review",
  low: "Low",
  medium: "Medium",
  high: "High",
  max: "Maximum",
  auto: "Automatic",
  manual: "Manual",
  default: "Factory default",
  dockerfile: "Dockerfile",
  image: "Container image",
  devcontainer: "Dev container",
  container: "Sandbox",
  machine: "Directly on this Mac",
};
const sampleTools = "Python 3.12, uv and the PostgreSQL client";
const sampleModels = [
  ["Aster 4", "Orbit", "low medium high"],
  ["Finch Pro", "Grove", "medium high max"],
  ["Aster 4 Mini", "Orbit", "low medium"],
  ["Quill 3", "Lumen", "medium"],
  ["Finch Fast", "Grove", "low high"],
  ["Quill 3 Plus", "Lumen", "medium high"],
  ["Aster 3", "Orbit", "low medium high"],
];
const quota = { Orbit: "68% left of 5h quota", Grove: "42% left of 7d quota", Lumen: "Quota unknown" };
function fixture(sample) {
  const is = (...ids) => ids.includes(sample);
  const models = sampleModels.map(([name, provider, levels], i) => ({
    id: i,
    name,
    provider,
    efforts: levels.split(" "),
  }));
  if (is("long"))
    for (let i = 1; i <= 38; i++)
      models.push({
        id: models.length,
        name: "Glimmer " + i + " Extended",
        provider: "Grove",
        efforts: ["low", "high"],
      });
  if (is("long")) {
    models[0].name = "Aster 4 Extended · Multilingual Engineering and Documentation Edition";
    models.at(-1).name = "Glimmer 38 Extended · Research and technical documentation";
  }
  if (is("limit")) {
    models[1].limit = true;
    models[2] = { id: 2, name: "Cedar", provider: "Sail", efforts: ["medium"], limit: true };
  }
  if (is("one")) models.splice(1);
  if (is("gone")) models[1].gone = true;
  const machine = is("machine", "switched"),
    bare = machine || is("empty", "declined");
  const base = {
    models: models.slice(0, 2).map((m, i) => ({ id: m.id, effort: i ? "medium" : "high" })),
    starts: { mode: "auto", maxOpen: machine ? "1" : "3" },
    environment: {
      run: machine ? "machine" : "container",
      tools: bare ? "" : sampleTools,
      source: is("empty", "machine") ? "default" : "image",
      image: is("empty", "machine") ? "" : "python:3.12-slim",
      dockerfile: "",
      devcontainer: "",
      dockerLines: "",
      install: "",
      build: "",
      test: is("empty") ? "" : "uv run pytest",
    },
    tracker: { teams: ["Studio", "Pages"], work: "ticket_with_review" },
  };
  if (is("long")) {
    base.tracker.teams[0] = "Studio for Visual Design, Prototyping and Cross-platform Product Engineering";
    base.environment.tools = "Python and the project’s testing tools. ".repeat(52).slice(0, 2000);
  }
  if (is("team-error")) base.tracker.teams[1] = "team-27";
  const draft = clone(base),
    status = {},
    error = {},
    opened = new Set();
  if (is("expanded", "long", "unknown", "legacy", "readonly")) for (const id of ["starts", "tracker"]) opened.add(id);
  if (is("expanded")) for (const id of ["advanced", "setup", "instructions", "lifecycle"]) opened.add(id);
  if (is("advanced", "machine")) opened.add("advanced");
  if (is("advanced", "expanded")) {
    base.environment.source = "dockerfile";
    base.environment.dockerfile = "docker/Dockerfile";
    base.environment.dockerLines = "RUN mkdir -p /opt/checks";
    draft.environment = clone(base.environment);
  }
  if (is("refused", "uncertain")) draft.tracker.teams = ["Studio", "Atlas"];
  if (is("refused", "conflict", "saving", "uncertain", "saved")) status.tracker = sample;
  if (is("dirty", "leave", "conflict", "saving", "offline", "refreshing")) draft.tracker.teams = ["Studio", "Index"];
  if (is("conflict")) base.tracker.teams = ["Studio", "Editions"];
  if (is("roles")) {
    draft.models.pop();
    status.models = "roles";
  }
  if (is("waiting")) {
    draft.models[0].effort = "low";
  }
  if (is("next")) draft.tracker.teams = ["Studio", "Editions"];
  if (is("failed")) draft.environment.tools = base.environment.tools = "Python 3.12, uv and postgres-client";
  if (is("fallback")) draft.models[0] = { id: 2, effort: "medium" };
  if (is("saved")) {
    base.tracker.teams = ["Studio", "Index"];
    draft.tracker = clone(base.tracker);
  }
  const pending = {};
  if (is("next", "waiting")) {
    const k = is("next") ? "tracker" : "models";
    pending[k] = clone(draft[k]);
    status[k] = "pending";
  }
  return {
    sample,
    models,
    base,
    draft,
    status,
    pending,
    error,
    opened,
    undo: is("saved") ? { tracker: { teams: ["Studio", "Pages"], work: base.tracker.work } } : {},
    adjusted: is("fallback") ? 2 : null,
    teamList: [...new Set([...base.tracker.teams, ...draft.tracker.teams, "Ink", "Atlas"])],
    machineNote: is("switched") ? "Changed for the next ticket. Open tickets finish where they started." : "",
    locationIssue: is("code", "platform", "expired") ? sample : "",
    name: is("long") ? "Lantern · Cross-platform publishing and design systems" : "Lantern",
    sync: is("sync-error") ? "failed" : "idle",
    project: is("paused", "resume") ? "Paused" : is("archived") ? "Archived" : is("down") ? "Down" : "Ready",
    build: is("decline")
      ? "proposal"
      : is("declined")
        ? "declined"
        : is("empty", "unbuilt", "approved", "building", "proposal", "failed")
          ? sample
          : "ready",
    open: is("open", "waiting", "switched", "preview", "confirm") ? 2 : 0,
    stale: is("refreshing", "offline"),
    busy: is("saving", "uncertain") ? "tracker" : "",
    preview: is("preview", "confirm"),
    readOnly: is("readonly"),
    old: is("legacy"),
    unknown: is("unknown"),
    listFailed: is("unreadable"),
    at: "10:42",
  };
}
// The URL selects a fixture. Edits live only in this page, separately from installed and pending settings.
let pendingExit;
let light = false,
  state,
  route,
  modalOrigin,
  picker;
const dialog = $("dialog");
const dirty = (k) => !eq(state.draft[k], state.pending[k] || state.base[k]);
const frozen = () => state.readOnly || state.stale || state.project !== "Ready";
const lock = (k) =>
  frozen() ||
  !!state.busy ||
  (k === "models" && (state.listFailed || state.old)) ||
  (k === "tracker" && (state.unknown || state.old)) ||
  (k === "environment" && state.unknown);
const disabled = (b) => (b ? "disabled" : "");
const announce = (t) => ($("#announce").textContent = t);
const fmtModel = ({ id, effort }) => state.models[id].name + " · " + labels[effort];
const startsClosed = () =>
  state.project !== "Ready" ||
  !!state.pending.models ||
  (state.base.environment.run === "container" && ["proposal", "building", "failed", "unbuilt"].includes(state.build));
function rail() {
  return `<div class="brand"><img src="assets/mark.svg" alt="">Factory<span class="grow"></span>${square("collapse", "Collapse sidebar", "panel")}</div>
 <nav aria-label="Board">${["Overview", "Inbox", "Board", "Agents", "Analytics"].map((t) => btn("frame:" + t, icon(t.toLowerCase(), 17) + t, "nav")).join("")}</nav>
 <div class="group">Projects</div><nav aria-label="Projects">${["Lantern", "Paper Kite", "Field Notes"].map((t) => btn("frame:" + t, icon("cube", 17) + t, "nav project")).join("")}</nav>
 <div class="grow"></div><div class="bottom"><a class="nav selected" href="${urlFor()}" aria-current="page">${icon("settings", 17)}Settings</a></div>`;
}
function shell() {
  $("aside").innerHTML = rail();
  $("header").innerHTML =
    `${square("menu", "Open navigation", "menu", 'id="menu"')}<div class="inline">${btn("projects", "Settings", "plain crumb")}${icon("right")}<strong>Project settings</strong></div>
 <span class="grow"></span>${state.sample === "loading" || state.sample === "missing" ? "" : `<span class="live ${state.stale ? "old" : ""}"><i></i>${state.stale ? "As of" : "Updated"} ${state.at} UTC</span>`}
 ${state.sample === "missing" ? "" : btn("jump", icon("list") + "<span>Sections</span>", "jump", 'aria-label="Jump to section"')}
 ${btn("examples", "Examples " + icon("down"), "", 'aria-haspopup="dialog"')}${square("theme", light ? "Use dark theme" : "Use light theme", light ? "moon" : "sun")}`;
}
function head() {
  const s = state;
  const problem =
    s.base.environment.run === "container" &&
    ["failed", "proposal", "building", "unbuilt"].includes(s.build) &&
    !s.localBuild;
  const notice = s.stale
    ? note(
        s.sample === "offline" ? "Offline since 10:42 UTC." : "Refreshing settings…",
        "Showing 10:42 UTC data. Retry to refresh, then save.",
        btn("retry", "Retry"),
      )
    : s.project === "Down"
      ? note(
          "Lantern stopped at 10:36 UTC.",
          "Lost connection. Pause the project, then start it again.",
          btn("goto:lifecycle", "Project controls"),
          "error",
        )
      : s.project === "Archived"
        ? note("This project is read-only.", "History stays available. An archived project cannot start again.")
        : s.project === "Paused"
          ? note(
              "New tickets are paused.",
              "Start the project to make changes.",
              btn("goto:lifecycle", "Project controls"),
            )
          : problem
            ? note(
                s.build === "failed"
                  ? "Sandbox build failed."
                  : s.build === "proposal"
                    ? "Setup needs approval."
                    : s.build === "unbuilt"
                      ? "The factory is restarting Lantern."
                      : "Preparing the sandbox.",
                s.build === "failed"
                  ? "Correct the tools and save again."
                  : s.build === "proposal"
                    ? "Review the steps to allow new tickets."
                    : "Use Check build to see the factory’s progress.",
                btn("goto:environment", s.build === "proposal" ? "Review setup" : "View setup"),
                s.build === "failed" ? "error" : "",
              )
            : s.readOnly
              ? note("Read only.", "Only the owner can change these settings. You can still open the board.")
              : s.old
                ? note("Some settings are unavailable.", "Update the factory to see models, teams and work type.")
                : "";
  return `<div class="mainTitle head"><div class="intro"><div class="titleLine"><h1 id="projectTitle" tabindex="-1">${esc(s.name)}</h1>${pill(s.stale ? "Earlier data" : problem && s.project === "Ready" ? "Waiting for setup" : s.project, s.stale || problem ? "warn" : s.project === "Down" ? "error" : s.project === "Ready" ? "" : "quiet")}</div>
 <p>${s.unknown ? "Open tickets unknown" : s.open + " open ticket" + (s.open === 1 ? "" : "s")} · ${startsClosed() ? "New starts closed" : s.unknown ? "Start status unknown" : labels[s.base.starts.mode] + " starts"}</p></div>
 <span class="grow"></span>${btn("frame:Board", "Open board " + icon("arrow"))}</div>${notice ? '<div class="banner">' + notice + "</div>" : ""}`;
}
function navLinks() {
  if (state.sample === "missing") return "";
  return Object.entries(names)
    .map(
      ([k, v]) =>
        `<a href="${urlFor(k)}" data-to="${k}">${v}${dirty(k) ? '<span class="warn" aria-label="Unsaved">•</span>' : ""}</a>`,
    )
    .join("");
}
function line(label, html, help = "", id = "", forId = id) {
  const tag = forId ? "label" : "div";
  return `<div class="line"><${tag} class="label" ${forId ? 'for="' + forId + '"' : ""}>${label}</${tag}><div class="field">${html}${help ? `<div class="help" ${id ? 'id="hint-' + id + '"' : ""}>${help}</div>` : ""}</div></div>`;
}
const fact = (label, value, help = "") => line(label, `<div class="value">${value}</div>`, help);
const attrs = (k, key, help) =>
  `id="${key}" name="${key}" data-section="${k}" ${disabled(lock(k))} ${help ? 'aria-describedby="hint-' + key + (key === "tools" ? " howTools" : "") + '"' : ""}`;
function select(k, key, options, extra = "", help = "", selected = state.draft[k][key]) {
  return `<span class="select"><select ${attrs(k, key, help)} ${extra}>${options.map((o) => `<option value="${o}" ${o === selected ? "selected" : ""}>${labels[o]}</option>`).join("")}</select><span class="chosen" aria-hidden="true">${labels[selected]}</span>${icon("down")}</span>`;
}
function input(k, key, name, help = "", rows = 0, extra = "") {
  const val = esc(state.draft[k][key]),
    at = attrs(k, key, help) + " " + extra;
  return line(
    name,
    rows ? `<textarea ${at} rows="${rows}">${val}</textarea>` : `<input ${at} value="${val}">`,
    help,
    key,
  );
}
const timing = {
  models: "On save, the factory restarts Lantern for the next ticket.",
  starts: "Applies the next time a ticket starts.",
  environment: "For the next ticket. The factory restarts the project automatically.",
  tracker: "For the next ticket. The factory restarts the project automatically.",
};
const ticketsBlockSave = (k) => state.open > 0 && (k === "environment" || k === "tracker");
function result(k) {
  const s = state,
    mode = s.status[k],
    d = dirty(k);
  if (s.error[k]) return ["error", s.error[k]];
  if (mode === "conflict") return ["warn", "Changed on another page. Compare teams."];
  if (mode === "refused") return ["error", "Refused. Atlas belongs to Paper Kite."];
  if (mode === "roles") return ["error", "Refused. Add a model that can review."];
  if (mode === "saving") return ["", "Checking with the factory…"];
  if (mode === "uncertain") return ["warn", "Outcome unknown. Check before retrying."];
  if (ticketsBlockSave(k))
    return d ? ["warn", "Unsaved · Finish open tickets to save."] : ["", "Finish open tickets before saving."];
  if (d)
    return [
      "warn",
      k === "environment" &&
      s.draft[k].run === "container" &&
      s.draft[k].tools.trim() &&
      s.draft[k].tools !== s.base[k].tools
        ? "Unsaved · Approval needed"
        : "Unsaved changes",
    ];
  if (mode === "pending")
    return [
      "good",
      k === "models"
        ? "Saved · The factory restarts Lantern when tickets finish."
        : "Pause Lantern, then choose Start project.",
    ];
  if (mode === "saved") return ["good", k === "tracker" ? "Saved · Next ticket" : "Saved"];
  if (frozen()) return ["", s.stale ? "Retry the refresh before saving." : "Read only"];
  if (s.open && k === "models") return ["", "On save, the factory restarts Lantern when open tickets finish."];
  return ["", timing[k]];
}
function footer(k) {
  const [tone, msg] = result(k),
    st = state.status[k],
    d = dirty(k);
  const held = ticketsBlockSave(k);
  const block = held || lock(k) || !!state.error[k] || !d || ["conflict", "refused", "roles"].includes(st);
  return `<div class="commands"><div class="status ${tone}" role="status" aria-atomic="true" tabindex="-1">${msg}</div>
 ${held ? btn("tickets", "View " + state.open + " open tickets", "plain link tickets", 'aria-haspopup="dialog"') : ""}
 ${
   st === "pending" && k === "tracker"
     ? btn("goto:lifecycle", "Project controls", "plain link")
     : st === "uncertain"
       ? btn("check", "Check status")
       : st === "conflict"
         ? btn("latest", "Use current") + btn("keep", "Keep my edit")
         : d && !state.busy && !frozen()
           ? btn("discard:" + k, "Discard", "plain")
           : state.undo[k] && !state.busy && !frozen()
             ? btn("undo:" + k, "Undo", "plain link")
             : ""
 }
 ${btn("save:" + k, st === "saving" ? "Saving…" : "Save", "save " + (block ? "" : "primary"), `aria-label="Save ${names[k].toLowerCase()}" ${disabled(block)}`)}</div>`;
}
function section(k, fields, caption = "", edit = true) {
  const s = state;
  const mobileFold = ["starts", "tracker"].includes(k);
  const closed = mobileFold && innerWidth <= 620 && !s.opened.has(k);
  const summary =
    s.unknown || (k === "tracker" && s.old)
      ? "Unknown"
      : k === "starts"
        ? labels[s.base.starts.mode] +
          " · Limit " +
          (s.base.environment.run === "machine" ? 1 : s.base.starts.maxOpen)
        : esc(s.base.tracker.teams.join(", ")) + " · " + labels[s.base.tracker.work];
  const heading =
    innerWidth <= 620 && mobileFold
      ? foldButton(k, closed ? summary : "", !closed)
      : `<div class="sectionHead"><h2 id="title-${k}" tabindex="-1">${names[k]}</h2>${caption ? `<span class="caption">${caption}</span>` : ""}</div>`;
  return `<section class="surface" id="${k}" aria-labelledby="title-${k}">${heading}<div id="body-${k}" ${closed ? "hidden" : ""}><div class="fields">${fields}</div>${edit ? `<div class="foot">${footer(k)}</div>` : ""}</div></section>`;
}
function foldButton(k, summary, on) {
  return `<h2 id="title-${k}">${btn("fold:" + k, `<span>${names[k]}</span><span class="summary">${dirty(k) && !on ? "Unsaved changes" : summary}</span>${icon(on ? "down" : "right")}`, "fold", `aria-expanded="${on}" aria-controls="body-${k}"`)}</h2>`;
}
function fold(k, summary, body) {
  const on = state.opened.has(k);
  return `<section id="${k}" class="surface" aria-labelledby="title-${k}">${foldButton(k, summary, on)}<div id="body-${k}" class="fields" ${on ? "" : "hidden"}>${body}</div></section>`;
}
function modelsView() {
  const s = state,
    items = s.draft.models,
    blocked = lock("models");
  if (s.listFailed || s.old)
    return section(
      "models",
      fact("Last known", s.base.models.map(fmtModel).join(", "), "These values may have changed.") +
        line(
          "Model list",
          note(
            "Models couldn’t be read.",
            s.old ? "Update the factory to choose models." : "The provider didn’t answer. Other settings still work.",
            s.old ? "" : btn("retryModels", "Retry"),
            "error",
          ),
        ),
      "",
      false,
    );
  const previous = s.open
    ? fact(
        "In use now",
        s.base.models.map(fmtModel).join(", "),
        "Open tickets keep these models. New starts wait if you save changes.",
      )
    : "";
  const rows = items
    .map(({ id, effort }, i) => {
      const m = s.models[id],
        n = i + 1,
        key = "model" + i;
      const picker = btn(
        "pick:" + i,
        esc(m.name) + icon("down"),
        "modelPick",
        `id="${key}" aria-label="Model ${n}, ${esc(m.name)}" aria-haspopup="listbox" aria-expanded="false" aria-describedby="hint-${key}" ${disabled(blocked || s.models.length === 1)}`,
      );
      const effortMenu = m.gone
        ? `<span class="value">${labels[effort]}</span>`
        : select("models", "effort" + i, m.efforts, `aria-label="Effort for ${esc(m.name)}"`, "", effort);
      const remove = items.length > 1 ? square("remove:" + i, "Remove " + m.name, "close", disabled(blocked)) : "";
      return line(
        "Model " + n,
        `<div class="modelFields">${picker}<span class="effort">Effort</span>${effortMenu}${remove}</div>`,
        `${m.provider} · ${m.limit ? "Quota used up · Resets at 12:00 UTC" : quota[m.provider]}${s.adjusted === id ? `<span class="warn"> · Effort changed to ${labels[effort]}</span>` : ""}${m.gone ? '<div class="error">No longer listed. Replace or remove this model.</div>' : ""}`,
        key,
      );
    })
    .join("");
  const available = s.models.some((m) => !m.gone && !items.some((item) => item.id === m.id));
  const add =
    available && items.length < 32
      ? line(
          "",
          btn(
            "pick:add",
            icon("plus") + "Add model",
            "plain add",
            `aria-haspopup="listbox" aria-expanded="false" ${disabled(blocked)}`,
          ),
        )
      : s.models.length === 1
        ? fact("Availability", "Only one model is available for this project.")
        : "";
  const exhausted = items.map(({ id }) => s.models[id]).find((model) => model.limit);
  return section(
    "models",
    previous + rows + add,
    exhausted ? esc(exhausted.name) + " · Quota used up" : "Checked at 10:42 UTC",
  );
}
function startsView() {
  const s = state;
  const modeHelp =
    s.draft.starts.mode === "auto"
      ? "Ready tickets start when a place opens."
      : "You start each ready ticket on the board.";
  const mode = line("Start mode", select("starts", "mode", ["auto", "manual"], "", modeHelp), modeHelp, "mode");
  const max =
    s.base.environment.run === "machine"
      ? fact("Open ticket limit", "1", "Only one ticket can run directly on this Mac.")
      : input(
          "starts",
          "maxOpen",
          "Open ticket limit",
          "Includes tickets waiting for review.",
          0,
          'type="number" min="1" step="1" max="2147483647"',
        );
  return section(
    "starts",
    s.unknown
      ? fact("Start policy", "Unknown", "The board didn’t report the start mode or ticket limit.") +
          line("", btn("reread", "Retry"))
      : mode + max,
    "",
    !s.unknown,
  );
}
const proposal = "RUN apt-get update && apt-get install -y postgresql-client\nRUN pip install uv";
function runHelp() {
  if (dirty("environment")) return "Save or discard edits to change location.";
  return (
    state.machineNote ||
    (state.base.environment.run === "machine"
      ? "Agents use tools installed on this Mac."
      : "Agents use an isolated container.")
  );
}
function environmentView() {
  const s = state,
    k = "environment",
    e = s.draft[k],
    mac = s.base[k].run === "machine",
    adv = s.opened.has("advanced");
  if (s.unknown)
    return section(
      k,
      fact("Where agents run", "Unknown", "The factory didn’t report the environment. Retry before making changes.") +
        line("", btn("reread", "Retry")),
      "",
      false,
    );
  const run = line(
    "Where agents run",
    select(k, "run", ["container", "machine"], disabled(dirty(k)), true),
    runHelp(),
    "run",
  );
  let fields = run;
  if (!mac) {
    const info = {
      declined: ["Request removed", "The factory restarts Lantern without the proposed tools.", "quiet"],
      empty: ["Nothing set", "New tickets use the factory’s default sandbox.", "quiet"],
      approved: ["Approved", "The factory restarts Lantern. The next ticket uses these steps.", ""],
      unbuilt: ["Preparing setup", "The factory restarts Lantern and builds the sandbox.", "warn"],
      building: ["Building", "The factory tests tools. Open tickets keep their setup.", "warn"],
      failed: ["Build failed", "“postgres-client” was not found. Fix the name and save again.", "error"],
      proposal: ["Needs approval", "Test passed. Review the steps. Open tickets keep their setup.", "warn"],
      ready: ["Ready", "Built at 10:34 UTC. Open tickets keep their setup.", ""],
    }[s.build];
    fields += fact(
      "Sandbox build",
      pill(info[0], info[2]) +
        (["building", "unbuilt"].includes(s.build)
          ? btn("buildStatus", "Check build", "plain link", disabled(frozen()))
          : ""),
      info[1],
    );
    if (s.build === "proposal")
      fields += line(
        s.base.environment.tools === sampleTools ? "Proposed setup" : "Example proposal",
        `<pre>${esc(proposal)}</pre><div class="inline">${btn("approve", "Approve setup", "primary", disabled(lock(k) || dirty(k)))}${btn("decline", "Decline", "", disabled(lock(k) || dirty(k)))}</div>`,
        dirty(k)
          ? "Discard your edits to approve the saved request."
          : "Approve for the next ticket or decline to remove the request.",
      );
    if (s.build === "failed")
      fields += line("Build output", "<pre>Step 3 · Install packages\nPackage postgres-client was not found.</pre>");
    fields += input(k, "tools", "Tools and packages", "For example, “Python 3.12 and pytest”.", 3);
    fields += line(
      "",
      '<p id="howTools">A model writes steps from your list. The factory builds and tests a sandbox. New tickets wait for your approval.</p>',
    );
  }
  fields +=
    "" +
    line(
      "",
      btn(
        "advanced",
        icon(adv ? "down" : "right") + (mac ? "Project commands" : "Sandbox source and commands"),
        "plain more",
        `aria-expanded="${adv}" aria-controls="advanced"`,
      ),
    );
  let extras = "";
  if (!mac) {
    const src = e.source;
    extras += line(
      "Sandbox source",
      select(k, "source", ["default", "image", "dockerfile", "devcontainer"]),
      "",
      "source",
    );
    if (src !== "default")
      extras += input(
        k,
        src,
        { image: "Container image", dockerfile: "Dockerfile path", devcontainer: "Dev container path" }[src],
      );
    if (src === "dockerfile")
      extras += input(
        k,
        "dockerLines",
        "Dockerfile instructions",
        "The factory adds these lines for the sandbox build.",
        3,
      );
  }
  extras += ["install", "build", "test"]
    .map((step, i) =>
      input(
        k,
        step,
        ["Install command", "Build command", "Test command"][i],
        i === 0 ? "Leave a command blank to use the factory default." : "",
        e[step].includes("\n") ? 3 : 1,
      ),
    )
    .join("");
  fields += `<div class="extras" id="advanced" ${adv ? "" : "hidden"}>${extras}</div>`;
  return section(k, fields);
}
function trackerView() {
  const s = state,
    k = "tracker",
    sync = s.sync;
  const syncLine = fact(
    "Linear",
    `<span role="status">${sync === "failed" ? "Sync failed" : sync === "busy" ? "Syncing…" : "Last sync at " + (sync === "done" ? "10:43" : "10:39") + " UTC"}</span><span class="grow"></span>` +
      btn(
        "sync",
        sync === "failed" ? "Retry" : "Sync now",
        "",
        disabled(s.readOnly || s.stale || sync === "busy" || s.project === "Archived"),
      ),
    sync === "failed" ? "No answer at 10:41 UTC. Tickets from 10:39 UTC are still here." : "",
  );
  if (s.old || s.unknown)
    return section(
      k,
      syncLine +
        fact(
          "Teams and work",
          "Unknown",
          s.old
            ? "Check the project file for the current values."
            : "The factory didn’t report the current settings.",
        ) +
        (s.old ? "" : line("", btn("reread", "Retry"))),
      "",
      false,
    );
  const previous =
    s.status.tracker === "conflict"
      ? fact("Current teams", esc(s.base.tracker.teams.join(", ")), "Another page changed this list at 10:43 UTC.")
      : s.pending.tracker
        ? fact("In use now", esc(s.base.tracker.teams.join(", ")), "The project file contains the selection below.")
        : "";
  const teams = s.draft.tracker.teams;
  const rows = teams
    .map((team, i) =>
      line(
        i ? "Team " + (i + 1) : "Tracker teams",
        `<div class="teamPair">${btn("team:" + i, esc(team) + icon("down"), "modelPick", `id="team${i}" aria-label="Team ${i + 1}, ${esc(team)}" aria-haspopup="listbox" aria-expanded="false" ${disabled(lock(k))}`)}${teams.length > 1 ? square("drop:" + i, "Remove " + team, "close", disabled(lock(k))) : ""}</div>`,
        i === 0 && s.sample === "team-error" ? "Some names are unavailable. IDs still work." : "",
        "team" + i,
      ),
    )
    .join("");
  return section(
    k,
    syncLine +
      previous +
      rows +
      line(
        "",
        btn(
          "team:add",
          icon("plus") + "Add team",
          "plain add",
          `aria-haspopup="listbox" aria-expanded="false" ${disabled(lock(k) || teams.length >= 20)}`,
        ),
      ) +
      line(
        "Work type",
        select(k, "work", ["ticket_with_review", "ticket_without_validation"]),
        "Choose whether a second agent reviews changes.",
        "work",
      ),
  );
}
function rest() {
  const s = state;
  const instructions = fold(
    "instructions",
    "All projects",
    fact("Project instructions", "The factory can’t save instructions for Lantern alone.") +
      fact("Shared entries", "Instructions and skills apply to all projects on the next agent run.") +
      line("", btn("shared", "View shared entries " + icon("arrow"))),
  );
  const setup = fold(
    "setup",
    "lantern-kit · main",
    fact("Repository", btn("frame:Repository", "studio/lantern-kit " + icon("arrow"), "plain link more")) +
      fact("Base branch", "main") +
      fact("Initial team", "Ink") +
      fact("Initial work type", "With agent review", "These are the values from when Lantern was added."),
  );
  const paused = s.project === "Paused",
    archived = s.project === "Archived",
    verb = paused ? "Start project" : "Pause project";
  const actions = archived
    ? fact("Archived", "History stays readable. This can’t be undone.")
    : line(
        "Ticket starts",
        btn(paused ? "resume" : "pause", verb, paused ? "" : "error", disabled(s.readOnly || s.stale || !!s.busy)),
        paused
          ? "The project’s programs start and tickets can start again."
          : "No new tickets start. You can still read the project and start it again.",
      ) +
      fact(
        "Archive project",
        btn("archive", "Review archive requirements"),
        "Archive in the factory terminal. History stays readable.",
      );
  return instructions + setup + fold("lifecycle", s.project, actions);
}
function draw() {
  closePicker();
  shell();
  const s = state,
    loading = s.sample === "loading";
  $("main").innerHTML =
    s.sample === "missing"
      ? '<h1 id="projectTitle" tabindex="-1">Project not found</h1>' +
        note(
          "Lantern isn’t in the project list.",
          "Check which projects you can open.",
          btn("projects", "All projects"),
        )
      : head() +
        `<div class="contents"><div class="sections">${modelsView() + startsView() + environmentView() + trackerView() + rest()}</div><nav class="index" aria-label="On this page"><div class="caption">On this page</div>${navLinks()}</nav></div>`;
  $("main").classList.toggle("loading", loading);
  $("main").inert = loading;
  $("main").setAttribute("aria-busy", String(loading));
  if (loading) announce("Loading settings…");
  for (const [section, { id, message }] of Object.entries(s.invalid || {})) {
    const t = $("#" + id),
      err = $("#" + section + " .status");
    if (t && err && s.error[section] === message) {
      t.setAttribute("aria-invalid", "true");
      err.id = section + "-error";
      t.setAttribute("aria-describedby", ((t.getAttribute("aria-describedby") || "") + " " + err.id).trim());
    }
  }
  fitText();
  mark();
}
function mark() {
  const targets = $$(".index a");
  if (!targets.length) return;
  const requested = targets.find((a) => a.dataset.to === route && $("#" + route).getBoundingClientRect().top >= 0);
  const chosen =
    innerHeight + scrollY >= document.documentElement.scrollHeight - 2
      ? requested || targets.at(-1)
      : targets.filter((a) => $("#" + a.dataset.to).getBoundingClientRect().top <= 100).at(-1) || targets[0];
  for (const a of targets) {
    a.classList.toggle("current", a === chosen);
    if (a === chosen) a.setAttribute("aria-current", "location");
    else a.removeAttribute("aria-current");
  }
}
addEventListener("scroll", mark, { passive: true });
function focus(q, scroll = false) {
  const el = typeof q === "string" ? $(q) : q;
  if (!el) return;
  el.focus({ preventScroll: true });
  if (scroll || el.getBoundingClientRect().top < 0 || el.getBoundingClientRect().bottom > innerHeight)
    el.scrollIntoView({ block: scroll ? "center" : "nearest" });
}
function position(id) {
  if (!$("#" + id)) id = "project";
  if (id === "project") scrollTo(0, 0);
  else $("#" + id).scrollIntoView({ block: "start" });
  focus(id === "project" ? "#projectTitle" : $("#" + id + " .fold") || $("#title-" + id));
  mark();
}
function themeChange() {
  const root = document.documentElement;
  if (root.classList.contains("light") === light) return;
  root.classList.add("changingTheme");
  root.classList.toggle("light", light);
  void root.offsetWidth;
  root.classList.remove("changingTheme");
}
function readRoute() {
  const [path, query] = location.hash.slice(1).split("?");
  const [dest, sample] = path.split("/");
  const key = Object.hasOwn(addresses, sample) ? sample : Object.hasOwn(addresses, dest) ? dest : "project";
  const id = Object.hasOwn(names, dest) ? dest : addresses[key] || "project";
  const params = new URLSearchParams(query);

  if (dialog.open) dialog.close();
  if (state && state.sample !== key && unsaved()) {
    const dest = location.hash;
    history.replaceState(null, "", state.url || urlFor("project"));
    pendingExit = { url: dest, key };
    show("leave");
    return;
  }
  light = params.get("theme") === "light";
  themeChange();
  if (!state || state.sample !== key) state = fixture(key);
  route = id;
  state.url = location.hash;
  if (["starts", "tracker", "instructions", "setup", "lifecycle"].includes(id)) state.opened.add(id);
  draw();
  position(id);
  if (addresses[key] === id && ["archive", "decline", "leave"].includes(key)) show(key);
  if (state.locationIssue && id === "environment")
    show(state.locationIssue === "expired" ? "mac" : "locationRefused");
  if (key === "confirm" && state.preview && id === "environment") {
    focus("#run");
    show("mac");
  }
  if (
    id === "lifecycle" &&
    ((key === "pause" && state.project === "Ready") || (key === "resume" && state.project === "Paused"))
  )
    show(key);
  if (params.has("audit") && !$("#audit-script")) {
    const script = document.createElement("script");
    script.id = "audit-script";
    script.src = "audit.js";
    document.body.append(script);
  }
}
function go(k, example = state.sample) {
  const url = urlFor(k, example);
  if (url === location.hash) readRoute();
  else location.hash = url;
}
function replace(k) {
  route = k;
  history.replaceState(null, "", urlFor(k));
  state.url = location.hash;
  shell();
  const n = $(".index");
  if (n) n.innerHTML = '<div class="caption">On this page</div>' + navLinks();
  mark();
}
addEventListener("hashchange", readRoute);
function closePicker() {
  if (picker) {
    picker.node.remove();
    picker.trigger.setAttribute("aria-expanded", "false");
    picker = null;
  }
}
const locationReasons = {
  code: "Approval codes are on. Only the factory terminal can change where agents run.",
  platform: "This computer isn’t a Mac. Keep the sandbox or move the project to a Mac.",
  expired: "The project changed. Review the current request again.",
};
// A local stand-in for an opaque digest. Production must use the exact server response.
function locationCall(s, request, approvedDigest) {
  const { target } = request;
  if (["platform", "code"].includes(s.locationIssue)) return { refused: s.locationIssue };
  const words = [
    target === "machine"
      ? "Agents can run installed tools and change files in their workspace and temporary folders. Shared caches and lock files can affect other apps. macOS limits file and network access. Only one ticket can run at a time."
      : "Agents will run in an isolated container using sandbox tools.",
    "The factory keeps the project’s commands and readable folders. The next ticket uses this location. Open tickets finish where they started.",
  ];
  const digest = JSON.stringify([request, s.at, s.base.environment, words]);
  if (approvedDigest === undefined) return { request, words, digest };
  if (s.locationIssue === "expired" || digest !== approvedDigest) return { refused: "expired" };
  return { target };
}
function unsaved() {
  return state && Object.keys(timing).some(dirty);
}
addEventListener("beforeunload", (e) => {
  if (unsaved()) {
    e.preventDefault();
    e.returnValue = true;
  }
});
readRoute();
function show(kind, arg = "") {
  if (!dialog.open) modalOrigin = document.activeElement;
  let title = "",
    body = "",
    actions = "";
  const s = state;
  switch (kind) {
    case "examples":
      title = "Examples";
      body =
        '<p>Fictional data. Opening an example starts a fresh copy.</p><div class="examples">' +
        Object.entries(scenarios)
          .map(
            ([group, list]) =>
              "<b>" +
              group +
              "</b>" +
              list
                .map((v, i) =>
                  i % 2
                    ? ""
                    : `<a href="${urlFor(addresses[v], v)}" data-example="${v}" class="${s.sample === v ? "selected" : ""}">${list[i + 1]}</a>`,
                )
                .join(""),
          )
          .join("") +
        "</div>";
      break;
    case "jump":
      title = "On this page";
      body = '<nav class="sectionsMenu">' + navLinks() + "</nav>";
      break;
    case "menu":
      title = "Factory";
      body = '<nav class="sectionsMenu">' + btn("projects", "All projects", "nav") + navLinks() + "</nav>";
      break;
    case "projects":
      title = "All projects";
      body =
        "<nav>" +
        ["Lantern", "Paper Kite", "Field Notes"]
          .map((t) => btn(t === "Lantern" ? "goto:project" : "frame:" + t, icon("cube") + t, "nav"))
          .join("") +
        "</nav>" +
        btn("shared", "Instructions and skills", "nav link");
      break;
    case "shared":
      title = "Instructions and skills";
      body =
        "<p>These entries apply to all projects on the next agent run. Manage them in Settings under All projects.</p><hr><strong>Check links · On</strong><p>Instruction · Keep references up to date.</p><strong>Inspect layouts · On</strong><p>Skill · Check the phone layout before review.</p>";
      break;
    case "frame":
      title = esc(arg);
      body = "<p>This preview covers project settings. The board keeps its existing navigation.</p>";
      break;
    case "mac": {
      const target = s.base.environment.run === "container" ? "machine" : "container";
      s.review = locationCall(s, { project: "Lantern", target });
      if (s.review.refused) return show("locationRefused");
      title = target === "machine" ? "Run Lantern directly on this Mac?" : "Run Lantern in a sandbox?";
      body = s.review.words.map((text) => "<p>" + esc(text) + "</p>").join("");
      actions = btn(
        "macDone",
        target === "machine" ? "Run on this Mac" : "Use sandbox",
        target === "machine" ? "danger" : "primary",
      );
      break;
    }
    case "locationRefused":
      title = "Location unchanged";
      body =
        "<p>" +
        esc(locationReasons[s.locationIssue]) +
        "</p><p>Lantern still runs in the sandbox. Open tickets keep their setup.</p>";
      actions = s.locationIssue === "expired" ? btn("reviewAgain", "Review again", "primary") : btn("close", "OK");
      break;
    case "archive":
      title = "Archive Lantern?";
      body =
        "<p>Archiving is permanent. You can read history but can never start Lantern again.</p><p>Finish open tickets and disconnect active integrations. Confirm the archive as owner in the factory terminal.</p>";
      actions = btn("close", "Got it");
      break;
    case "tickets":
      title = "Open tickets in Lantern";
      body = "<p><strong>Fix the print margins</strong> · In progress</p><p><strong>Update the cover layout</strong> · In review</p><hr>" +
        (s.base.starts.mode === "auto"
          ? "<p>To prevent new starts, set Start mode to Manual and save in Ticket starts.</p>"
          : "<p>Start mode is Manual. Leave new tickets on the board until you save.</p>") +
        "<p>When both tickets finish, return to save your edits. They stay in this tab.</p>";
      actions = btn("goto:starts", "Ticket starts");
      break;
    case "pause":
      title = "Pause Lantern?";
      body = s.open
        ? "<p>Two tickets are open. They keep running. Finish them before pausing Lantern.</p>"
        : "<p>No tickets are open. No new tickets will start until you start Lantern again. You can still read its history.</p>";
      actions = s.open ? btn("close", "Got it") : btn("paused", "Pause project", "danger");
      break;
    case "leave":
      title = "Leave without saving?";
      body =
        "<p>Your edits to " +
        Object.keys(timing)
          .filter(dirty)
          .map((k) => names[k])
          .join(", ") +
        " will be lost.</p>";
      actions = btn("leaveNow", "Discard and leave", "danger");
      break;
    case "decline":
      title = "Decline this setup for Lantern?";
      body =
        "<p>Remove the tools request and these proposed steps. The factory restarts Lantern with its existing source and commands. The next ticket uses that sandbox.</p><pre>" +
        esc(proposal) +
        "</pre>";
      actions = btn("declined", "Decline and remove", "danger");
      break;
    case "resume":
      title = "Start Lantern?";
      body =
        "<p>The project’s programs will start again. " +
        (s.base.starts.mode === "auto"
          ? "Ready tickets can start automatically."
          : "You can start tickets on the board.") +
        "</p>";
      actions = btn("resumed", "Start project", "primary");
      break;
    case "approve":
      title = "Approve this setup for Lantern?";
      body =
        "<p>The factory restarts Lantern automatically. The next ticket uses these steps. Check the versions before approving.</p><pre>" +
        esc(proposal) +
        "</pre>";
      if (s.base.environment.tools !== sampleTools)
        body = "<p>Example only. This preview uses fixed steps.</p>" + body;
      actions = btn("approved", "Approve setup", "primary");
      break;
  }
  dialog.innerHTML = `<div class="stack"><div class="inline"><h2 class="grow" id="dialogTitle">${title}</h2>${square("close", "Close", "close")}</div>${body}${actions ? '<div class="commands">' + (actions.includes('data-do="close"') ? "" : btn("close", "Cancel")) + actions + "</div>" : ""}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  focus($("button", dialog));
}
function dismiss() {
  state.review = null;
  pendingExit = undefined;
  dialog.close();
  if (modalOrigin?.isConnected) focus(modalOrigin);
  else if (route === "environment") focus("#run");
  else focus("#" + route + " .fold");
}
dialog.addEventListener("cancel", (e) => {
  e.preventDefault();
  dismiss();
});
dialog.addEventListener("click", (e) => {
  if (e.target !== dialog) return;
  const b = dialog.getBoundingClientRect();
  if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dismiss();
});
function placePicker() {
  if (!picker) return;
  const { node, trigger } = picker,
    rect = trigger.getBoundingClientRect();
  const w = Math.min(innerWidth - 32, Math.max(rect.width, 420));
  const below = innerHeight - rect.bottom - 20,
    above = rect.top - 20;
  const up = below < 300 && above > below;
  Object.assign(node.style, {
    width: w + "px",
    left: Math.max(16, Math.min(innerWidth - 16 - w, rect.left)) + "px",
    maxHeight: Math.max(132, Math.min(354, up ? above : below)) + "px",
    top: up ? "auto" : rect.bottom + 6 + "px",
    bottom: up ? innerHeight - rect.top + 6 + "px" : "auto",
  });
}
addEventListener("resize", placePicker);
addEventListener(
  "scroll",
  () => {
    if (picker) {
      const rect = picker.trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight) closePicker();
      else placePicker();
    }
  },
  { passive: true },
);
function openPicker(trigger, index) {
  closePicker();
  const node = document.createElement("div");
  node.className = "picker";
  trigger.setAttribute("aria-expanded", "true");
  node.innerHTML =
    '<input role="combobox" id="filter" autocomplete="off" placeholder="Find a model or provider" aria-label="Find a model or provider" aria-controls="choices" aria-expanded="true" aria-autocomplete="list"><div id="choices" class="list" role="listbox" aria-label="Models for Lantern"></div>';
  document.body.append(node);
  const team = trigger.dataset.do.startsWith("team:");
  if (team) {
    const search = $("input", node);
    search.placeholder = "Find a team or enter a new name";
    search.setAttribute("aria-label", search.placeholder);
    $(".list", node).setAttribute("aria-label", "Teams for Lantern");
  }
  picker = { node, trigger, index, team, active: 0, options: [] };
  placePicker();
  filterModels();
  focus("#filter");
}
function filterModels() {
  const p = picker,
    q = $("#filter").value.toLowerCase().trim();
  if (p.team) {
    const name = $("#filter").value.trim();
    const rows = state.teamList.map((name, id) => ({ name, id })).filter((m) => m.name.toLowerCase().includes(q));
    if (name && Array.from(name).length <= 100 && !rows.some((m) => m.name.toLowerCase() === q))
      rows.push({ name, id: state.teamList.length, new: true });
    p.options = rows.filter((m) => !state.draft.tracker.teams.includes(m.name));
    $("#choices").innerHTML =
      rows
        .map((m) => {
          const used = !p.options.includes(m);
          return `<div class="option" role="option" id="choice${m.id}" data-model="${m.id}" aria-selected="${used}" aria-disabled="${used}"><strong>${esc(m.name)}</strong><small>${used ? "Already chosen" : m.new ? "Check this name with the tracker on save" : "Seen on this project"}</small></div>`;
        })
        .join("") || '<div class="option">Use up to 100 characters.</div>';
    announce(p.options.length + " teams available");
    highlight(0);
    return;
  }
  const list = state.models.filter((m) => (m.name + " " + m.provider).toLowerCase().includes(q));
  const used = state.draft.models.map((v) => v.id);
  p.options = list.filter((m) => !used.includes(m.id) && !m.gone);
  $("#choices").innerHTML =
    list
      .map((m) => {
        const selected = used.includes(m.id),
          reason = m.gone ? "No longer listed" : selected ? "Already chosen" : "";
        return `<div class="option" role="option" id="choice${m.id}" data-model="${m.id}" aria-selected="${selected}" aria-disabled="${!!reason}"><strong>${m.name}</strong><span class="muted">${reason}</span><small>${m.provider} · ${m.limit ? "Quota used up · Resets at 12:00 UTC" : quota[m.provider]}</small></div>`;
      })
      .join("") || '<div class="option">No matches. Try another name.</div>';
  announce(p.options.length + " models available");
  highlight(0);
}
function highlight(n) {
  const { options } = picker;
  $$(".option.active").forEach((el) => el.classList.remove("active"));
  $("#filter").removeAttribute("aria-activedescendant");
  if (!options.length) return;
  picker.active = (n + options.length) % options.length;
  const el = $("#choice" + options[picker.active].id);
  el.classList.add("active");
  $("#filter").setAttribute("aria-activedescendant", el.id);
  el.scrollIntoView({ block: "nearest" });
}
function choose(id) {
  if (!picker?.options.some((m) => m.id === id)) return;
  if (picker.team) {
    const team = picker.options.find((m) => m.id === id);
    const teams = state.draft.tracker.teams;
    const i = picker.index === "add" ? teams.length : Number(picker.index);
    if (team.new) state.teamList.push(team.name);
    teams[i] = team.name;
    edited("tracker");
    draw();
    focus("#team" + i);
    announce(team.name + " selected. Unsaved changes.");
    return;
  }
  const items = state.draft.models;
  const i = picker.index === "add" ? items.length : Number(picker.index);
  const m = state.models[id],
    levels = m.efforts;
  const effort = [items[i]?.effort, "medium"].find((x) => levels.includes(x)) || levels[0];
  state.adjusted = items[i] && items[i].effort !== effort ? id : null;
  items[i] = { id, effort };
  edited("models");
  draw();
  focus("#effort" + i);
  announce(m.name + " selected. Effort " + labels[effort] + ". Unsaved changes.");
}
document.addEventListener("pointerdown", (e) => {
  if (picker && !picker.node.contains(e.target) && !picker.trigger.contains(e.target)) closePicker();
});
document.addEventListener("keydown", (e) => {
  const k = e.key,
    t = e.target;
  if (picker) {
    if (k === "Escape" || k === "Tab") {
      const trigger = picker.trigger;
      closePicker();
      focus(trigger);
      if (k === "Escape") e.preventDefault();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End", "Enter"].includes(k)) return;
    e.preventDefault();
    if (k === "Enter") choose(picker.options[picker.active]?.id);
    else highlight(k === "Home" ? 0 : k === "End" ? -1 : picker.active + (k === "ArrowDown" ? 1 : -1));
    return;
  }
  if (dialog.open) return;
  if (k === "ArrowDown" && t.matches('[data-do^="pick:"],[data-do^="team:"]')) {
    e.preventDefault();
    t.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === "Enter") {
    t.closest("section")?.querySelector(".save")?.click();
    return;
  }
  if (t.matches("input,textarea,select")) return;
  if (k === "?" && state.sample !== "missing") show("jump");
});
function edited(k) {
  for (const field of $$("#" + k + " [aria-invalid=true]")) {
    field.removeAttribute("aria-invalid");
    const hint = $("#hint-" + field.id);
    if (hint) field.setAttribute("aria-describedby", hint.id + (field.id === "tools" ? " howTools" : ""));
    else field.removeAttribute("aria-describedby");
  }
  if (state.status[k] !== "conflict") state.status[k] = state.pending[k] ? "pending" : "";
  state.error[k] = "";
  if (state.invalid) delete state.invalid[k];
}
function update(k) {
  const foot = $("#" + k + " .foot");
  if (foot) foot.innerHTML = footer(k);
  const n = $(".index");
  if (n) n.innerHTML = '<div class="caption">On this page</div>' + navLinks();
  mark();
}
document.addEventListener("input", (e) => {
  const t = e.target,
    k = t.dataset.section;
  if (t.id === "filter") {
    filterModels();
    return;
  }
  if (!k || lock(k) || t.tagName === "SELECT") return;
  state.draft[k][t.name] = t.value;
  edited(k);
  update(k);
  if (k === "environment") {
    fitText();
    if ($("#run")) {
      $("#run").disabled = dirty(k);
      $("#hint-run").textContent = runHelp();
    }
  }
  const approval = $('[data-do="approve"]');
  if (approval) {
    approval.disabled = dirty("environment");
    $('[data-do="decline"]').disabled = approval.disabled;
    $(".help", approval.closest(".field")).textContent = dirty("environment")
      ? "Discard your edits to approve the saved request."
      : "Approve for the next ticket or decline to remove the request.";
  }
});
document.addEventListener("change", (e) => {
  const t = e.target,
    k = t.dataset.section;
  if (!k || lock(k) || t.tagName !== "SELECT") return;
  if (t.name === "run") {
    t.value = state.base.environment.run;
    show("mac");
    return;
  }
  if (k === "models") {
    state.adjusted = null;
    state.draft.models[Number(t.name.slice(6))].effort = t.value;
  } else state.draft[k][t.name] = t.value;
  edited(k);
  draw();
  focus("#" + t.id);
});
function validate(k) {
  const d = state.draft[k];
  if (k === "starts" && (!Number.isInteger(+d.maxOpen) || +d.maxOpen < 1 || +d.maxOpen > 2147483647))
    return ["maxOpen", "Use a whole number from 1 to 2,147,483,647."];
  if (k === "models") {
    const i = d.findIndex((v) => state.models[v.id].gone);
    if (i >= 0) return ["model" + i, "Remove or replace the missing model."];
  }
  if (k === "tracker") {
    const i = d.teams.findIndex((team) => team.toLowerCase() === "atlas");
    if (i >= 0) return ["team" + i, "Refused. Atlas belongs to Paper Kite."];
  }
  if (k === "environment") {
    if (d.source !== "default" && !d[d.source].trim())
      return [
        d.source,
        "Enter the " +
          { image: "container image", dockerfile: "Dockerfile path", devcontainer: "dev container path" }[d.source] +
          ".",
      ];
    if (new TextEncoder().encode(JSON.stringify(JSON.stringify(d))).length > 112 * 1024)
      return [
        d.run === "machine" ? "install" : "tools",
        "This environment is too large. Shorten it or edit the project file.",
      ];
  }
}
function report(k) {
  draw();
  focus("#" + k + " .status");
  announce(names[k] + ". " + result(k)[1]);
}
function save(k, undo = false) {
  const s = state;
  if (ticketsBlockSave(k) || lock(k) || !dirty(k) || s.status[k] === "conflict") return;
  const bad = validate(k);
  if (bad) {
    s.error[k] = bad[1];
    s.invalid ??= {};
    s.invalid[k] = { id: bad[0], message: bad[1] };
    if (k === "environment" && bad[0] !== "tools") s.opened.add("advanced");
    draw();
    focus("#" + bad[0], true);
    announce(bad[1]);
    return;
  }
  const next = clone(s.draft[k]),
    prev = clone(s.pending[k] || s.base[k]);
  s.busy = k;
  s.status[k] = "saving";
  report(k);
  setTimeout(() => {
    if (state !== s) return;
    s.status[k] = "saved";
    s.busy = "";
    if (undo) delete s.undo[k];
    else s.undo[k] = prev;
    s.at = "10:43";
    if (k === "models" && s.open && !eq(next, s.base[k])) {
      s.pending[k] = next;
      s.status[k] = "pending";
    } else {
      delete s.pending[k];
      s.base[k] = next;
    }
    if (k === "models") s.adjusted = null;
    if (k === "environment" && next.run === "container") {
      s.localBuild = true;
      if (next.tools !== prev.tools && next.tools.trim()) s.build = "building";
      else if (!next.tools.trim() && next.source === "default") s.build = "empty";
      else if (s.build !== "proposal") s.build = "unbuilt";
    }
    const stayed = $("#" + k)?.contains(document.activeElement);
    const target = document.activeElement.id;
    draw();
    if (stayed) focus("#" + k + " .status");
    else if (target) focus(document.getElementById(target));
    announce(names[k] + ". " + result(k)[1]);
  }, 750);
}
document.addEventListener("click", (e) => {
  const item = e.target.closest("[data-model]");
  if (item && picker) {
    choose(+item.dataset.model);
    return;
  }
  const a = e.target.closest("a");
  if (a && a.hash && !e.metaKey && !e.ctrlKey) {
    e.preventDefault();
    if (dialog.open) dialog.close();
    if (a.dataset.example && unsaved()) {
      pendingExit = { url: a.hash, key: a.dataset.example };
      show("leave");
      return;
    }
    if (a.dataset.example) {
      state = fixture(a.dataset.example);
    }
    if (a.hash === location.hash) readRoute();
    else location.hash = a.hash;
    return;
  }
  const t = e.target.closest("button");
  if (!t) return;
  if (t.id === "skip") {
    position("project");
    return;
  }
  if (!t.dataset.do) return;
  const [action, k] = t.dataset.do.split(":"),
    s = state;
  if (["frame", "projects", "shared"].includes(action) && unsaved()) {
    pendingExit = { action, k };
    show("leave");
    return;
  }
  switch (action) {
    case "leaveNow": {
      const exit = pendingExit || { url: urlFor("project", "project"), key: "project" };
      pendingExit = undefined;
      dialog.close();
      if (exit.url) {
        state = fixture(exit.key);
        if (location.hash === exit.url) readRoute();
        else location.hash = exit.url;
      } else {
        for (const key of Object.keys(timing))
          if (dirty(key)) {
            s.draft[key] = clone(s.pending[key] || s.base[key]);
            s.status[key] = "";
            s.error[key] = "";
          }
        draw();
        show(exit.action, exit.k);
      }
      break;
    }
    case "team":
      openPicker(t, k);
      break;
    case "drop": {
      const teams = s.draft.tracker.teams;
      const removed = teams.splice(+k, 1);
      edited("tracker");
      draw();
      focus("#team" + Math.min(+k, teams.length - 1));
      announce(removed + " removed. Unsaved changes.");
      break;
    }
    case "archive":
    case "decline":
      show(action);
      break;
    case "declined":
      dialog.close();
      s.build = "declined";
      s.at = "10:43";
      s.base.environment.tools = "";
      s.draft.environment.tools = "";
      delete s.undo.environment;
      s.status.environment = "saved";
      draw();
      position("environment");
      announce("Request removed.");
      break;
    case "reviewAgain":
      s.locationIssue = "";
      show("mac");
      break;
    case "menu":
    case "collapse":
      if (innerWidth <= 760) show("menu");
      else {
        document.body.classList.toggle("collapsed");
        focus(document.body.classList.contains("collapsed") ? "#menu" : '[data-do="collapse"]');
      }
      break;
    case "theme":
      light = !light;
      themeChange();
      replace(route);
      focus('[data-do="theme"]');
      break;
    case "close":
      dismiss();
      break;
    case "goto":
      if (dialog.open) dialog.close();
      go(k);
      break;
    case "examples":
    case "projects":
    case "jump":
    case "shared":
    case "frame":
    case "tickets":
    case "pause":
    case "resume":
    case "approve":
      show(action, k);
      break;
    case "macDone": {
      const review = s.review;
      const response = review ? locationCall(s, review.request, review.digest) : { refused: "expired" };
      s.review = null;
      if (response.refused) {
        s.locationIssue = response.refused;
        show("locationRefused");
        break;
      }
      const target = response.target;
      s.at = "10:43";
      s.base.environment.run = target;
      s.preview = false;
      s.locationIssue = "";
      s.draft.environment.run = target;
      if (target === "container" && !s.base.environment.tools && s.base.environment.source === "default")
        s.build = "empty";
      s.status.environment = "";
      s.error.environment = "";
      delete s.undo.environment;
      s.machineNote = "Changed for the next ticket. Open tickets finish where they started.";
      dialog.close();
      draw();
      focus("#run");
      announce(s.machineNote);
      break;
    }
    case "paused":
    case "resumed":
      dialog.close();
      s.project = action === "paused" ? "Paused" : "Ready";
      if (action === "resumed" && s.pending.tracker) {
        s.base.tracker = s.pending.tracker;
        delete s.pending.tracker;
        s.status.tracker = "saved";
      }
      s.opened.add("lifecycle");
      draw();
      focus("#lifecycle .fold");
      announce("Lantern · " + s.project);
      break;
    case "approved":
      dialog.close();
      s.build = "approved";
      s.at = "10:43";
      s.status.environment = "saved";
      delete s.undo.environment;
      draw();
      position("environment");
      announce("Setup approved. The factory restarts Lantern automatically.");
      break;
    case "advanced":
    case "fold": {
      const id = k || "advanced",
        open = !s.opened.has(id);
      if (open) s.opened.add(id);
      else s.opened.delete(id);
      draw();
      if (id !== "advanced") replace(open ? id : "project");
      focus('[data-do="' + t.dataset.do + '"]');
      break;
    }
    case "pick":
      if (picker?.trigger === t) closePicker();
      else openPicker(t, k);
      break;
    case "remove": {
      const items = s.draft.models;
      if (items.length === 1) return;
      const removed = s.models[items.splice(+k, 1)[0].id];
      edited("models");
      draw();
      focus("#model" + Math.min(+k, items.length - 1));
      announce(removed.name + " removed. Unsaved changes.");
      break;
    }
    case "retryModels":
      s.listFailed = false;
      draw();
      position("models");
      break;
    case "retry":
      s.stale = false;
      draw();
      position("project");
      announce("Settings refreshed. Your edits are here.");
      break;
    case "reread":
      s.unknown = false;
      draw();
      position(t.closest("section").id);
      break;
    case "discard":
      if (k === "models") s.adjusted = null;
      s.draft[k] = clone(s.pending[k] || s.base[k]);
      edited(k);
      report(k);
      break;
    case "undo":
      s.draft[k] = clone(s.undo[k]);
      edited(k);
      save(k, true);
      break;
    case "save":
      save(k);
      break;
    case "latest":
      s.draft.tracker = clone(s.base.tracker);
      s.status.tracker = "";
      report("tracker");
      break;
    case "keep":
      s.status.tracker = "";
      report("tracker");
      break;
    case "check":
      s.busy = "";
      s.status.tracker = "refused";
      report("tracker");
      break;
    case "sync":
      s.sync = "busy";
      draw();
      focus("#title-tracker");
      setTimeout(() => {
        if (s !== state) return;
        s.sync = "done";
        const el = $("#tracker .value");
        if (el) {
          el.nextElementSibling?.remove();
          el.innerHTML =
            '<span role="status">Last sync at 10:43 UTC</span><span class="grow"></span>' + btn("sync", "Sync now");
          if (document.activeElement === $("#title-tracker")) focus($('[data-do="sync"]'));
        }
        announce("Tracker synced at 10:43 UTC.");
      }, 720);
      break;
    case "buildStatus":
      s.build =
        s.build === "unbuilt" ? (s.base.environment.tools && !s.localBuild ? "building" : "ready") : "proposal";
      draw();
      position("environment");
      break;
  }
});
function fitText() {
  for (const t of $$("textarea")) {
    if (!t.clientWidth) continue;
    t.style.height = "";
    const base = t.offsetHeight;
    if (t.scrollHeight > t.clientHeight + 1) t.style.height = Math.max(base, t.scrollHeight + 2) + "px";
  }
}
document.fonts.ready.then(fitText);
matchMedia("(max-width:620px)").addEventListener("change", () => draw());
addEventListener("resize", fitText);
