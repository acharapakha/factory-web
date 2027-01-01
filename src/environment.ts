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

export type ReportedEnvironment = EnvironmentSettings & { readonly proposedInstructions?: string };

export interface ProjectEnvironmentRead {
  readonly revision?: string;
  readonly environment?: string | undefined;
}

const sources = ["image", "dockerfile", "devcontainer"] as const;
const fields = [...sources, "instructions", "tools"];
const commands = ["install", "build", "test"];
// The engine reserves this header as the boundary between manual and generated instructions.
const setupMarker = /(?:^|\n)# factory setup [a-f0-9]{64} [a-f0-9]{64}\n/;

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
    const manual = typeof instructions === "string" ? instructions.split(setupMarker, 1)[0] : undefined;
    const reported: ReportedEnvironment = {
      ...editable,
      ...(text(manual) && { instructions: manual }),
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
