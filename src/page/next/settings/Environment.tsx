import { useState } from "react";
import type { EnvironmentBuild, EnvironmentSettings, ReportedEnvironment } from "../../../environment.ts";
import { clock } from "../../view.ts";
import { writeUnseen } from "../../visible-text.ts";
import { Dialog } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Choice, Line } from "./Line.tsx";
import { TOOLS } from "./SettingsLoading.tsx";

const MACHINE = "Directly on this Mac";

export const SOURCES = ["image", "dockerfile", "devcontainer"] as const;
export const STEPS = ["install", "build", "test"] as const;
type Source = (typeof SOURCES)[number];
type TextField = Source | "tools" | "instructions" | (typeof STEPS)[number];
export type EnvironmentDraft = Partial<Record<TextField, string>> & { source?: Source | "" };

const labels: Record<TextField, string> = {
  image: "Container image",
  dockerfile: "Dockerfile path",
  devcontainer: "Dev container path",
  tools: "Tools and packages",
  instructions: "Dockerfile instructions",
  install: "Install command",
  build: "Build command",
  test: "Test command",
};

const examples = {
  image: "node:24",
  dockerfile: "docker/Dockerfile",
  devcontainer: ".devcontainer/devcontainer.json",
};

const sourceErrors = {
  image: "Enter a container image.",
  dockerfile: "Enter a Dockerfile path.",
  devcontainer: "Enter a dev container path.",
};

export function environmentValues(current: EnvironmentSettings | null | undefined, draft: EnvironmentDraft) {
  return {
    source: draft.source ?? SOURCES.find((name) => current?.[name]) ?? "",
    image: draft.image ?? current?.image ?? "",
    dockerfile: draft.dockerfile ?? current?.dockerfile ?? "",
    devcontainer: draft.devcontainer ?? current?.devcontainer ?? "",
    tools: draft.tools ?? current?.tools ?? "",
    instructions: draft.instructions ?? current?.instructions ?? "",
    install: draft.install ?? current?.commands?.install ?? "",
    build: draft.build ?? current?.commands?.build ?? "",
    test: draft.test ?? current?.commands?.test ?? "",
  };
}

const ADVICE = {
  tools: "Correct the tools and save again.",
  source: "Correct the sandbox source and save again.",
  both: "Correct the tools or the sandbox source and save again.",
  machine: "Correct the project commands and save again.",
};

/** What the owner can change after a failed build. */
export function buildAdvice(current: EnvironmentSettings | null | undefined) {
  if (current?.run === "machine") return ADVICE.machine;
  const source = current?.instructions || SOURCES.some((name) => current?.[name]);
  return current?.tools ? (source ? ADVICE.both : ADVICE.tools) : ADVICE.source;
}

function buildState(current: ReportedEnvironment | null, build: EnvironmentBuild | undefined) {
  if (!current) return ["grey", "Nothing set", "New tickets use the factory’s default sandbox."];
  if (current.proposedInstructions)
    return [
      "orange",
      "Needs approval",
      `${build?.state === "built" ? "Test passed. " : ""}Review the steps. New tickets wait for your approval.`,
    ];
  switch (build?.state) {
    case "not_built":
      return ["orange", "Not built yet", "The factory builds and tests it before the next ticket starts."];
    case "building":
      return ["orange", "Building", "The factory tests it. Open tickets keep their setup."];
    case "built":
      return ["green", "Ready", `Built at ${clock(build.since)}. Open tickets keep their setup.`];
    case "failed":
      return ["red", "Build failed", buildAdvice(current)];
    default:
      return ["grey", "Unknown", "The factory didn’t report a build."];
  }
}

interface Props {
  name: string;
  current: ReportedEnvironment | null | undefined;
  build: EnvironmentBuild | undefined;
  values: ReturnType<typeof environmentValues>;
  disabled: boolean;
  canChange: boolean;
  readFailed: boolean;
  invalidSource: boolean;
  approveSetup: (proposal: string) => void;
  /** Why the proposed setup can't be approved now. */
  approvalBlocked: string | undefined;
  change: <K extends keyof EnvironmentDraft>(field: K, value: NonNullable<EnvironmentDraft[K]>) => void;
}

export function Environment({
  name: project,
  current,
  build,
  values,
  disabled,
  canChange,
  readFailed,
  invalidSource,
  approveSetup,
  approvalBlocked,
  change,
}: Props) {
  /** The steps that the owner is asked about. Others can take their place while the question is open. */
  const [asked, ask] = useState<string>();
  function field(name: TextField, rows?: number, help?: string) {
    const id = `environment-${name}`;
    const error = invalidSource && values.source === name ? sourceErrors[values.source] : undefined;
    const props = {
      id,
      name,
      value: values[name],
      disabled: disabled || current === undefined,
      form: "project-options",
      "aria-invalid": !!error,
      "aria-describedby":
        [error && `${id}-error`, help && `${id}-help`, name === "tools" && `${id}-steps`].filter(Boolean).join(" ") ||
        undefined,
    };
    return (
      <Line label={labels[name]} htmlFor={id} key={name}>
        {rows ? (
          <textarea {...props} rows={rows} onChange={(event) => change(name, event.currentTarget.value)} />
        ) : (
          <input
            {...props}
            placeholder={values.source === name ? examples[values.source] : undefined}
            onChange={(event) => change(name, event.currentTarget.value)}
          />
        )}
        {error && (
          <span className="small red" id={`${id}-error`} role="alert">
            {error}
          </span>
        )}
        {help && (
          <p className="small" id={`${id}-help`}>
            {help}
          </p>
        )}
        {name === "tools" && (
          <p className="small settingInk" id={`${id}-steps`}>
            {TOOLS.steps}
          </p>
        )}
      </Line>
    );
  }
  const machine = current?.run === "machine";
  const buildOutput = build?.outputLines?.join("\n");
  // A literal escape must stay distinguishable from a character written out by the preview.
  const proposal = current?.proposedInstructions;
  const preview = proposal
    ?.replace(/\\(?=u\{[0-9a-f]+\})/g, "\\u{5c}")
    .split("\n")
    .map(writeUnseen)
    .join("\n");
  const [tone, state, advice] = buildState(current ?? null, build);
  return (
    <>
      <Line label="Where agents run">
        <div className="settingValue">{current === undefined ? "Unknown" : machine ? MACHINE : "Sandbox"}</div>
        <p className="small">
          {machine
            ? "Agents use tools installed on this Mac. Only one ticket can run at a time."
            : current !== undefined
              ? "Agents use an isolated container."
              : "The factory didn’t report the current environment."}
        </p>
        {current !== undefined && readFailed && (
          <p className="small">Environment controls wait for a fresh answer from the factory.</p>
        )}
        {(!canChange || current === undefined) && (
          <p className="small">
            Check the project file or use <code>project change</code> in the factory terminal.
          </p>
        )}
      </Line>
      {current !== undefined && (!machine || build) && (
        <Line label={machine ? "Environment build" : "Sandbox build"}>
          <div className="settingValue" role="status">
            <span className={`pill ${tone}`}>
              <i />
              {state}
            </span>
          </div>
          <p className="small">{advice}</p>
        </Line>
      )}
      {buildOutput && (
        <Line label="Build output">
          <pre className="environmentOutput">{buildOutput}</pre>
        </Line>
      )}
      {proposal && (
        <Line label={<h3>Proposed setup</h3>} id="setup-proposal" tabIndex={-1}>
          <pre className="environmentOutput">{preview}</pre>
          {canChange ? (
            <>
              <p className="small" id="approve-help">
                {approvalBlocked ?? "Check the steps and versions, then approve them for the next ticket."}
              </p>
              <div>
                <button
                  type="button"
                  className="primary"
                  aria-describedby="approve-help"
                  disabled={disabled || !!approvalBlocked}
                  onClick={() => ask(proposal)}
                >
                  Approve setup
                </button>
              </div>
            </>
          ) : (
            <p className="small">
              Approve this setup with <code>project change --approve-setup</code> in the factory terminal.
            </p>
          )}
        </Line>
      )}
      {!machine && field("tools", 3, TOOLS.example)}
      {current !== undefined && (
        <details className="environmentAdvanced">
          <summary>
            <Icon name="right" />
            {machine ? "Project commands" : "Sandbox source and commands"}
          </summary>
          {!machine && (
            <>
              <Line label="Sandbox source" htmlFor="environment-source">
                <Choice
                  id="environment-source"
                  value={values.source}
                  disabled={disabled}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    change("source", SOURCES.find((name) => name === value) ?? "");
                  }}
                >
                  <option value="">Factory default</option>
                  <option value="image">Container image</option>
                  <option value="dockerfile">Dockerfile</option>
                  <option value="devcontainer">Dev container</option>
                </Choice>
              </Line>
              {values.source && field(values.source)}
              {values.source === "dockerfile" && field("instructions", 3)}
            </>
          )}
          {STEPS.map((step) =>
            field(step, 1, step === "install" ? "Leave a command blank to use the factory default." : undefined),
          )}
        </details>
      )}
      {asked && (
        <Dialog
          title={proposal === asked ? `Approve this setup for ${project}?` : "The proposed setup changed"}
          close={() => ask(undefined)}
        >
          <div className="stack">
            <p>
              {proposal === asked
                ? "The factory restarts the project automatically. The next ticket uses these steps, and new tickets can start. Check the versions before approving."
                : "Close this and review the current steps."}
            </p>
            <div className="row wrap">
              <span className="grow" />
              <button type="button" onClick={() => ask(undefined)}>
                {proposal === asked ? "Cancel" : "OK"}
              </button>
              {proposal === asked && (
                <button
                  type="button"
                  className="primary"
                  disabled={disabled || !!approvalBlocked}
                  onClick={() => {
                    ask(undefined);
                    approveSetup(asked);
                  }}
                >
                  Approve setup
                </button>
              )}
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
