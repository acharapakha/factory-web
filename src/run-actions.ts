import type { CallOptions, createClient } from "@acharapakha/factory-client/sdk";

export interface RunActions {
  readonly canOpen: boolean;
  readonly attachCommand?: string;
  readonly attachHidden?: true;
}

export interface Opened {
  readonly editor: string;
  readonly warning: string;
}

interface RunClient {
  getRunActions(id: string, call?: CallOptions): Promise<RunActions & { projectId: string; runId: string }>;
  openRunFolder(
    body: { requestId: string; targetProjectId: string; itemId: string; runId: string },
    call?: CallOptions,
  ): Promise<{
    requestId: string;
    answer: ({ variant: "opened"; runId: string } & Opened) | { variant: "refused"; reason: string };
  }>;
}

// Neither operation appears in the factory's capability lists.
export function runClient(client: ReturnType<typeof createClient> & Partial<RunClient>): RunClient | undefined {
  if (typeof client.getRunActions !== "function" || typeof client.openRunFolder !== "function") return undefined;
  return client as RunClient;
}
