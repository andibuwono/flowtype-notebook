import { CompletionProvider, ProviderError } from "./types";

export async function testConnection(
  provider: CompletionProvider,
  signal: AbortSignal,
  traceId?: string,
  maxTokens = 80,
): Promise<string> {
  let visibleCharacters = 0;
  for await (const chunk of provider.complete({
    prefix: "The goal is to",
    maxTokens,
    signal,
    traceId,
  }))
    visibleCharacters += chunk.trim().length;
  return visibleCharacters > 0
    ? "Connection successful: the provider returned visible text."
    : "Connection reached the provider, but the model returned no visible text. Check reasoning and finish_reason in the debug response; a higher token limit or a non-reasoning model may help.";
}

export function connectionErrorMessage(
  error: unknown,
  signal: AbortSignal,
): string {
  if (signal.aborted)
    return signal.reason?.name === "TimeoutError"
      ? "Connection test timed out after 60 seconds."
      : "Connection test cancelled.";
  if (error instanceof ProviderError) return error.message;
  return "Connection test failed unexpectedly. Inspect the debug panel for the last completed request stage.";
}
