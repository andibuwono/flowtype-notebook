import type { CompletionUsage } from "./types";
/** Usage is optional and provider-reported; never infer it from reasoning text. */
export function parseUsage(value: unknown): CompletionUsage | undefined {
  if (!value || typeof value !== "object") return;
  const usage = value as Record<string, unknown>;
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (
    !Number.isSafeInteger(input) ||
    !Number.isSafeInteger(output) ||
    Number(input) < 0 ||
    Number(output) < 0
  )
    return;
  const details = usage.completion_tokens_details as
    | Record<string, unknown>
    | undefined;
  const reasoning = details?.reasoning_tokens;
  const promptDetails=usage.prompt_tokens_details as Record<string,unknown>|undefined;
  const cached=promptDetails?.cached_tokens;
  return {
    ...(Number.isSafeInteger(cached) && Number(cached)>=0 ? {cachedInputTokens:Number(cached)} : {}),
    inputTokens: Number(input),
    outputTokens: Number(output),
    reasoningTokens:
      Number.isSafeInteger(reasoning) && Number(reasoning) >= 0
        ? Number(reasoning)
        : undefined,
  };
}
