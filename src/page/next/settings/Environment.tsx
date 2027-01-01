import type { EnvironmentSettings } from "../../../environment.ts";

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

interface Props {
  current: EnvironmentSettings | null | undefined;
  values: ReturnType<typeof environmentValues>;
  disabled: boolean;
  canChange: boolean;
  change: <K extends keyof EnvironmentDraft>(field: K, value: NonNullable<EnvironmentDraft[K]>) => void;
}

export function Environment({ current, values, disabled, canChange, change }: Props) {
  function field(name: TextField, multiline = false) {
    const id = `environment-${name}`;
    const props = { id, name, value: values[name], disabled, form: "project-options" };
    return (
      <label className="setting stack" htmlFor={id} key={name}>
        {labels[name]}
        {multiline ? (
          <textarea {...props} rows={3} onChange={(event) => change(name, event.currentTarget.value)} />
        ) : (
          <input {...props} onChange={(event) => change(name, event.currentTarget.value)} />
        )}
      </label>
    );
  }
  return (
    <section>
      <div className="section">
        <h2>Environment</h2>
      </div>
      <div className="surface rows environmentSettings">
        <div className="setting stack">
          <p>
            Changes apply to new tickets after the project restarts. The factory prepares the environment when a ticket
            starts. For build failures, check that ticket in the factory terminal or check the runner log.
          </p>
          {current === undefined && <p>The factory didn’t report the current environment.</p>}
          {current === null && <p>No project environment is set.</p>}
          {(!canChange || current === undefined) && (
            <p>
              Check the project file or use <code>project change</code> in the factory terminal.
            </p>
          )}
        </div>
        {current !== undefined && (
          <>
            <label className="setting stack">
              Environment source
              <select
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
            </label>
            {values.source && field(values.source)}
            {field("instructions", true)}
            {field("tools", true)}
            <p className="setting small">
              Review and approve generated tool setup in the factory terminal with <code>project list</code> and{" "}
              <code>project change --approve-setup</code>.
            </p>
            <p className="setting small">Leave a command blank to use the factory default.</p>
            {STEPS.map((step) => field(step, true))}
          </>
        )}
      </div>
    </section>
  );
}
