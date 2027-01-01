// The editable part of the engine's project environment. Readable paths stay in the engine.
export interface EnvironmentSettings {
  readonly run?: "container" | "machine";
  readonly image?: string;
  readonly dockerfile?: string;
  readonly devcontainer?: string;
  readonly instructions?: string;
  readonly tools?: string;
  readonly commands?: Partial<Record<"install" | "build" | "test", string>>;
}

export type ReportedEnvironment = EnvironmentSettings & {
  readonly approvedSetup?: string;
  readonly proposedInstructions?: string;
};

export interface EnvironmentBuild {
  readonly state: "not_built" | "building" | "built" | "failed";
  readonly since: string;
  readonly outputLines?: readonly string[];
}

export interface ProjectEnvironmentRead {
  readonly revision?: string;
  readonly environment?: string | undefined;
  readonly environmentBuild?: EnvironmentBuild;
}

const sources = ["image", "dockerfile", "devcontainer"] as const;
const fields = [...sources, "instructions", "tools"];
const commands = ["install", "build", "test"];
// The engine reserves this header as the boundary between manual and generated instructions.
const setupHeader = /(?:^|\n)# factory setup(?=[\t\r\n ]|$)/;
const setupMarker = /^\n?# factory setup [a-f0-9]{64} [a-f0-9]{64}\n/;

function mapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && value.isWellFormed() && !value.includes("\0");
}

function isSettings(value: unknown): value is EnvironmentSettings {
  if (!mapping(value) || sources.filter((name) => Object.hasOwn(value, name)).length > 1) return false;
  return Object.entries(value).every(([name, field]) => {
    if (name === "run") return field === "container" || field === "machine";
    if (name === "commands")
      return mapping(field) && Object.entries(field).every(([key, command]) => commands.includes(key) && text(command));
    return value.run !== "machine" && fields.some((key) => key === name) && text(field);
  });
}

export function readEnvironmentBuild(value: unknown): EnvironmentBuild | undefined {
  if (!mapping(value)) return;
  const { state, since, untrustedOutput } = value;
  if (state !== "not_built" && state !== "building" && state !== "built" && state !== "failed") return;
  if (typeof since !== "string" || !/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(since) || !Number.isFinite(Date.parse(since)))
    return;
  if (
    untrustedOutput !== undefined &&
    (typeof untrustedOutput !== "string" || untrustedOutput.length > 16_000 || !untrustedOutput.isWellFormed())
  )
    return;
  // Keep line breaks structural so the response can still escape hidden characters in each line.
  const outputLines = untrustedOutput?.replaceAll("\t", "  ").split(/\r\n|\n|\r/);
  return { state, since, ...(outputLines && { outputLines }) };
}

export function isEnvironmentChange(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const parsed: unknown = JSON.parse(value);
    if (mapping(parsed) && Object.hasOwn(parsed, "approveSetup"))
      return Object.keys(parsed).length === 1 && text(parsed.approveSetup);
    return isSettings(parsed);
  } catch {
    return false;
  }
}

export function environmentText(value: string | undefined): string | undefined {
  if (value === undefined) return;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed === null) return "null";
    if (!mapping(parsed)) return;
    const { readable: _, proposedInstructions, ...settings } = parsed;
    if (!isSettings(settings)) return;
    const { instructions, ...editable } = settings;
    const stored = typeof instructions === "string" ? instructions : "";
    const setupAt = stored.search(setupHeader);
    const approvedSetup = setupAt >= 0 ? stored.slice(setupAt) : undefined;
    if (approvedSetup) {
      const marker = approvedSetup.match(setupMarker);
      if (!marker || !text(approvedSetup.slice(marker[0].length))) return;
    }
    const manual = setupAt >= 0 ? stored.slice(0, setupAt) : stored;
    const reported: ReportedEnvironment = {
      ...editable,
      ...(manual && { instructions: manual }),
      ...(approvedSetup && { approvedSetup }),
      ...(text(proposedInstructions) && { proposedInstructions }),
    };
    // Keep a reversible JSON string through the server's control-character escaping.
    return JSON.stringify(reported).replace(
      /[^ -~]/g,
      (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  } catch {
    return;
  }
}
