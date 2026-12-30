import type { CallOptions, createClient } from "@acharapakha/factory-client/sdk";

type Client = ReturnType<typeof createClient>;
type Receipt = Awaited<ReturnType<Client["getCommand"]>>;

/** Only the fields the board reads. The factory owns the conversation across all starts of the ticket. */
interface ChatClient {
  getTicketChat(
    id: string,
    call?: CallOptions,
  ): Promise<{
    projectId: string;
    itemId: string;
    state: "idle" | "answering" | "failed";
    turns: readonly {
      id: string;
      question: string;
      answer: string | null;
      failure: string | null;
      sources: readonly { label: string }[];
    }[];
  }>;
  askTicket(
    id: string,
    body: {
      commandId: Receipt["commandId"];
      schemaId: "urn:factory:human-desk:AskTicket:1";
      payload: { text: string };
    },
    call?: CallOptions,
  ): Promise<Receipt>;
}

export function chatClient(client: Client & Partial<ChatClient>): ChatClient | undefined {
  if (typeof client.getTicketChat !== "function" || typeof client.askTicket !== "function") return undefined;
  return client as ChatClient;
}
