// The editable part of the engine's project environment. Readable paths and setup proposals stay in the engine.
export interface EnvironmentSettings {
  readonly run?: "container";
  readonly image?: string;
  readonly dockerfile?: string;
  readonly devcontainer?: string;
  readonly instructions?: string;
  readonly tools?: string;
  readonly commands?: Partial<Record<"install" | "build" | "test", string>>;
}

export interface ProjectEnvironmentRead {
  readonly revision?: string;
  readonly environment?: string | undefined;
}

const sources = ["image", "dockerfile", "devcontainer"] as const;
const fields = [...sources, "instructions", "tools"];
const commands = ["install", "build", "test"];

function mapping(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): boolean {
  return typeof value === "string" && !!value.trim() && value.isWellFormed() && !value.includes("\0");
}

function isSettings(value: unknown): value is EnvironmentSettings {
  if (!mapping(value) || sources.filter((name) => Object.hasOwn(value, name)).length > 1) return false;
  return Object.entries(value).every(([name, field]) => {
    if (name === "run") return field === "container";
    if (name === "commands")
      return mapping(field) && Object.entries(field).every(([key, command]) => commands.includes(key) && text(command));
    return fields.some((key) => key === name) && text(field);
  });
}

export function isEnvironmentChange(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    return isSettings(JSON.parse(value));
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
    const { readable: _, proposedInstructions: __, ...settings } = parsed;
    if (!isSettings(settings)) return;
    // Keep a reversible JSON string through the server's control-character escaping.
    return JSON.stringify(settings).replace(
      /[^ -~]/g,
      (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
  } catch {
    return;
  }
}
