import type { EnvironmentBuild, EnvironmentSettings, ReportedEnvironment } from "../../../environment.ts";
import { writeUnseen } from "../../visible-text.ts";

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

const buildLabels: Record<EnvironmentBuild["state"], string> = {
  not_built: "Environment has yet to build.",
  building: "Environment build in progress.",
  built: "Environment build succeeded.",
  failed: "Environment build failed.",
};

interface Props {
  current: ReportedEnvironment | null | undefined;
  build: EnvironmentBuild | undefined;
  values: ReturnType<typeof environmentValues>;
  disabled: boolean;
  canChange: boolean;
  readFailed: boolean;
  invalidSource: boolean;
  approveSetup: () => void;
  change: <K extends keyof EnvironmentDraft>(field: K, value: NonNullable<EnvironmentDraft[K]>) => void;
}

export function Environment({
  current,
  build,
  values,
  disabled,
  canChange,
  readFailed,
  invalidSource,
  approveSetup,
  change,
}: Props) {
  function field(name: TextField, rows?: number) {
    const id = `environment-${name}`;
    const error = invalidSource && values.source === name ? sourceErrors[values.source] : undefined;
    const help = name === "tools" ? `${id}-help` : undefined;
    const props = {
      id,
      name,
      value: values[name],
      disabled,
      form: "project-options",
      "aria-invalid": !!error,
      "aria-describedby": error ? `${id}-error` : help,
    };
    return (
      <div className="row wrap setting" key={name}>
        <div className="grow">
          <label htmlFor={id}>
            <strong>{labels[name]}</strong>
          </label>
          {help && (
            <p className="small" id={help}>
              Describe the tools you need in plain words.
            </p>
          )}
        </div>
        <div className="environmentControl">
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
        </div>
      </div>
    );
  }
  const buildOutput = build?.outputLines?.join("\n");
  // A literal escape must stay distinguishable from a character written out by the preview.
  const proposal = current?.proposedInstructions;
  const preview = proposal
    ?.replace(/\\(?=u\{[0-9a-f]+\})/g, "\\u{5c}")
    .split("\n")
    .map(writeUnseen)
    .join("\n");
  return (
    <section>
      <div className="section">
        <h2>Environment</h2>
      </div>
      <div className="surface rows environmentSettings">
        <div className="setting stack">
          <p>
            Changes apply to new tickets after the project restarts. The factory prepares the environment when a ticket
            starts.
            {!build && " For build failures, check that ticket in the factory terminal or check the runner log."}
          </p>
          {build && <p role="status">{buildLabels[build.state]}</p>}
          {buildOutput && <pre className="environmentOutput">{buildOutput}</pre>}
          {current === undefined && <p>The factory didn’t report the current environment.</p>}
          {current === null && <p>No project environment is set.</p>}
          {current !== undefined && readFailed && <p>Environment controls wait for a fresh answer from the factory.</p>}
          {(!canChange || current === undefined) && (
            <p>
              Check the project file or use <code>project change</code> in the factory terminal.
            </p>
          )}
        </div>
        {current?.proposedInstructions && (
          <section className="setting stack" aria-labelledby="setup-proposal">
            <h3 id="setup-proposal">Proposed setup</h3>
            <p>Tickets wait until you approve the proposed setup.</p>
            <pre className="environmentOutput">{preview}</pre>
            {canChange ? (
              <div>
                <button type="button" disabled={disabled} onClick={approveSetup}>
                  Approve setup
                </button>
              </div>
            ) : (
              <p>
                Approve this setup with <code>project change --approve-setup</code> in the factory terminal.
              </p>
            )}
          </section>
        )}
        {current?.run === "machine" && <p className="setting">Agents run directly on this machine.</p>}
        {current !== undefined && current?.run !== "machine" && (
          <>
            <div className="row wrap setting">
              <label className="grow" htmlFor="environment-source">
                <strong>Environment source</strong>
              </label>
              <select
                id="environment-source"
                className="environmentControl"
                value={values.source}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  const source = SOURCES.find((name) => name === value) ?? "";
                  change("source", source);
                }}
              >
                <option value="">Factory default</option>
                <option value="image">Image</option>
                <option value="dockerfile">Dockerfile</option>
                <option value="devcontainer">Dev container</option>
              </select>
            </div>
            {values.source && field(values.source)}
            {values.source === "dockerfile" && field("instructions", 3)}
            {field("tools", 3)}
          </>
        )}
        {current !== undefined && (
          <>
            <p className="setting small">Leave a command blank to use the factory default.</p>
            {STEPS.map((step) => field(step, values[step].includes("\n") ? 3 : 1))}
          </>
        )}
      </div>
    </section>
  );
}
