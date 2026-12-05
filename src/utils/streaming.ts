import { ProviderError } from "../providers/types";
/** Parse SSE independently of network chunk boundaries, including CRLF and multiline data. */
export async function* parseSSE(
  stream: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      buffer = buffer.replace(/\r\n/g, "\n");
      let end: number;
      while ((end = buffer.indexOf("\n\n")) >= 0) {
        const event = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = event
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data) yield data;
      }
      if (done) {
        if (buffer.trim()) {
          const data = buffer
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (data) yield data;
        }
        break;
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* Preserve the original abort or parsing error. */
    }
    reader.releaseLock();
  }
}
export function parseDelta(data: string): string | null {
  if (data === "[DONE]") return null;
  try {
    const obj = JSON.parse(data) as {
      choices?: Array<{ delta?: { content?: unknown } }>;
      error?: unknown;
    };
    if (obj.error || !Array.isArray(obj.choices)) throw new Error();
    const content = obj.choices[0]?.delta?.content;
    if (content != null && typeof content !== "string") throw new Error();
    return content ?? "";
  } catch {
    throw new ProviderError(
      "malformed",
      "The provider returned a malformed response.",
    );
  }
}
