import { OpenAICompatibleProvider } from "./OpenAICompatibleProvider";
import { ProviderConfig } from "./types";

// Ephemeral routing identifier shared by Go requests for this plugin session.
// It contains no vault, device, account, or note identifiers and is never persisted.
const sessionId =
  globalThis.crypto?.randomUUID?.() ??
  `flowtype-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
export class OpenCodeGoProvider extends OpenAICompatibleProvider {
  constructor(config: ProviderConfig) {
    super(config, "OpenCode Go");
  }
  protected requestHeaders(): Record<string, string> {
    return {
      "User-Agent": this.config.clientName ?? "FlowType",
      "x-opencode-session": sessionId,
      ...super.requestHeaders(),
    };
  }
}
