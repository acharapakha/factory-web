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

type Client = ReturnType<typeof createClient>;
type Work = Awaited<ReturnType<Client["getWorkStatus"]>>;
type Run = Awaited<ReturnType<Client["getRunActivity"]>>;

interface RunClient {
  getRunActions(id: string, call?: CallOptions): Promise<RunActions & { projectId: string; runId: string }>;
  openRunFolder(
    body: { requestId: string; targetProjectId: Work["projectId"]; itemId: Work["itemId"]; runId?: Run["runId"] },
    call?: CallOptions,
  ): Promise<{
    requestId: string;
    answer: ({ variant: "opened"; runId: string } & Opened) | { variant: "refused"; reason: string };
  }>;
}

// Neither operation appears in the factory's capability lists.
export function runClient(client: Client & Partial<RunClient>): RunClient | undefined {
  if (typeof client.getRunActions !== "function" || typeof client.openRunFolder !== "function") return undefined;
  return client as RunClient;
}
