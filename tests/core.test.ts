import { describe, it, expect, vi, afterEach } from "vitest";
import { Debouncer, RequestGate } from "../src/utils/cancellation";
import { extractContext } from "../src/completion/CompletionContext";
import { parseDelta, parseSSE } from "../src/utils/streaming";
import {
  OpenAICompatibleProvider,
  validateConfig,
} from "../src/providers/OpenAICompatibleProvider";
import type { ProviderConfig } from "../src/providers/types";
const config: ProviderConfig = {
  id: "test",
  baseURL: "https://example.com/v1",
  apiKey: "secret",
  model: "test",
  headers: {},
  temperature: 0.2,
  streaming: true,
};
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("scheduling and cancellation", () => {
  it("debounces and cancels scheduled work", () => {
    vi.useFakeTimers();
    const d = new Debouncer(),
      fn = vi.fn();
    d.schedule(fn, 500);
    vi.advanceTimersByTime(400);
    d.schedule(fn, 500);
    vi.advanceTimersByTime(499);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    d.schedule(fn, 1);
    d.cancel();
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("aborts old requests and rejects stale results", () => {
    const gate = new RequestGate();
    const first = gate.start();
    const second = gate.start();
    expect(first.signal.aborted).toBe(true);
    expect(first.isCurrent()).toBe(false);
    expect(second.isCurrent()).toBe(true);
    gate.cancel();
    expect(second.signal.aborted).toBe(true);
    expect(second.isCurrent()).toBe(false);
  });
});
describe("context and stream", () => {
  it("bounds context around cursor and handles zero limits", () => {
    expect(extractContext("abcdefghijklmnop", 8, 1, 1)).toEqual({
      prefix: "efgh",
      suffix: "ijkl",
    });
    expect(extractContext("abc", 3, 0, 0)).toEqual({ prefix: "", suffix: "" });
  });
  it("parses split SSE and rejects malformed payloads", async () => {
    const bytes = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const part of [
          'data: {"choices":[{"delta":{"content":"Hi"}}]}\r',
          "\n\r\ndata: [DO",
          "NE]\n\n",
        ])
          c.enqueue(bytes.encode(part));
        c.close();
      },
    });
    const events = [];
    for await (const e of parseSSE(stream)) events.push(e);
    expect(events.map(parseDelta)).toEqual(["Hi", null]);
    expect(() => parseDelta("{oops")).toThrow(/malformed/);
  });
});
describe("provider", () => {
  it("validates endpoints and headers", () => {
    expect(() =>
      validateConfig({ ...config, baseURL: "file:///tmp/a" }),
    ).toThrow();
    expect(() =>
      validateConfig({ ...config, headers: { Authorization: "bad" } }),
    ).toThrow();
    expect(() => validateConfig({ ...config, model: "" })).toThrow();
    expect(() => validateConfig(config)).not.toThrow();
  });
  it("sends bounded context and yields streamed chunks", async () => {
    const body =
      'data: {"choices":[{"delta":{"content":" there"}}]}\n\ndata: [DONE]\n\n';
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    let output = "";
    for await (const chunk of new OpenAICompatibleProvider(config).complete({
      prefix: "Hello",
      suffix: "!",
      maxTokens: 10,
    }))
      output += chunk;
    expect(output).toBe(" there");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://example.com/v1/chat/completions");
    expect(JSON.parse(init.body)).toMatchObject({
      model: "test",
      max_tokens: 10,
      stream: true,
    });
    expect(JSON.parse(JSON.parse(init.body).messages[1].content)).toMatchObject({BEFORE_CURSOR:'Hello',AFTER_CURSOR:'!'});
  });
  it.each([
    [401, "authentication"],
    [404, "model"],
    [429, "rate-limit"],
  ])("classifies HTTP %s", async (status, kind) => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status })),
    );
    const run = async () => {
      for await (const _ of new OpenAICompatibleProvider(config).complete({
        prefix: "hello",
      })) {
      }
    };
    await expect(run()).rejects.toMatchObject({ kind });
  });
});
