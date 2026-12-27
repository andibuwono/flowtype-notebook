import { afterEach, expect, it, vi } from "vitest";
import { OctaProvider } from "../src/providers/OctaProvider";
import { OpenAICompatibleProvider } from "../src/providers/OpenAICompatibleProvider";
import { parseUsage } from "../src/providers/usage";
import {
  contextPrompt,
  DEFAULT_SYSTEM_PROMPT,
  GENERATION_SYSTEM_PROMPT,
} from "../src/completion/CompletionPrompt";
import { ProviderConfig } from "../src/providers/types";
const config: ProviderConfig = {
  id: "octa",
  baseURL: "https://example.com/v1",
  apiKey: "private",
  model: "glm-5.3-flash",
  headers: {},
  temperature: 0.2,
  streaming: false,
};
const drain = async (provider: OpenAICompatibleProvider) => {
  let content = "";
  for await (const chunk of provider.complete({
    prefix: "The goal is to",
    maxTokens: 80,
  }))
    content += chunk;
  return content;
};
afterEach(() => vi.unstubAllGlobals());

it("uses low GLM reasoning without increasing the configured token limit, and records actual usage", async () => {
  const onUsage = vi.fn();
  const fetch = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [
          {
            message: { content: " help.", reasoning_content: "" },
            finish_reason: "stop",
          },
        ],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 3,
          completion_tokens_details: { reasoning_tokens: 0 },
        },
      }),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  expect(await drain(new OctaProvider({ ...config, onUsage }))).toBe(" help.");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    max_tokens: 80,
    thinking: { type: "enabled" },
    reasoning_effort: "low",
  });
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({
    inputTokens: 100,
    outputTokens: 3,
    reasoningTokens: 0,
  });
});
it("keeps generic requests free of model-specific controls by default", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: " help." } }] }),
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await drain(new OpenAICompatibleProvider(config));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty(
    "thinking",
  );
  expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty(
    "reasoning_effort",
  );
});
it("supports provider defaults and prevents an unsupported GLM disable request", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: " help." } }] }),
      ),
    );
  vi.stubGlobal("fetch", fetch);
  await drain(
    new OctaProvider({ ...config, reasoningMode: "provider-default" }),
  );
  expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty(
    "thinking",
  );
  fetch.mockClear();
  await expect(
    drain(new OctaProvider({ ...config, reasoningMode: "disabled" })),
  ).rejects.toMatchObject({ kind: "configuration" });
  expect(fetch).not.toHaveBeenCalled();
});
it("streams only visible content, including a final usage-only event", async () => {
  const onUsage = vi.fn();
  const body =
    [
      { choices: [{ delta: { reasoning_content: "private analysis" } }] },
      { choices: [{ delta: { content: " help." }, finish_reason: "stop" }] },
      {
        choices: [],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 9,
          completion_tokens_details: { reasoning_tokens: 6 },
        },
      },
    ]
      .map((chunk) => "data: " + JSON.stringify(chunk) + "\n\n")
      .join("") + "data: [DONE]\n\n";
  const fetch = vi.fn().mockResolvedValue(new Response(body));
  vi.stubGlobal("fetch", fetch);
  expect(
    await drain(new OctaProvider({ ...config, streaming: true, onUsage })),
  ).toBe(" help.");
  expect(JSON.parse(fetch.mock.calls[0][1].body).stream_options).toEqual({
    include_usage: true,
  });
  expect(onUsage).toHaveBeenCalledExactlyOnceWith({
    inputTokens: 100,
    outputTokens: 9,
    reasoningTokens: 6,
  });
});
it("sends only the Ask prompt, excluding both sides of the note", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      new Response(
        JSON.stringify({ choices: [{ message: { content: "Hello team!" } }] }),
      ),
    );
  vi.stubGlobal("fetch", fetch);
  const provider = new OpenAICompatibleProvider(config);
  for await (const _ of provider.complete({
    prefix: "PRIVATE NOTE",
    suffix: "PRIVATE SUFFIX",
    prompt: "Write a friendly greeting.",
  })) {
  }
  const body = JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.messages).toEqual([
    { role: "system", content: GENERATION_SYSTEM_PROMPT },
    { role: "user", content: "Write a friendly greeting." },
  ]);
  expect(JSON.stringify(body)).not.toContain("PRIVATE");
});
it("preserves exact whitespace within the cursor boundaries", () => {
  expect(JSON.parse(contextPrompt("Ends with space ", " suffix"))).toEqual({BEFORE_CURSOR:'Ends with space ',AFTER_CURSOR:' suffix'});
  expect(DEFAULT_SYSTEM_PROMPT).toContain("unfinished word");
});
it("distinguishes unavailable usage from actual zero reasoning", () => {
  expect(parseUsage(undefined)).toBeUndefined();
  expect(
    parseUsage({ prompt_tokens: -1, completion_tokens: 2 }),
  ).toBeUndefined();
  expect(
    parseUsage({
      prompt_tokens: 10,
      completion_tokens: 3,
      completion_tokens_details: { reasoning_tokens: 0 },
    })?.reasoningTokens,
  ).toBe(0);
});

it("identifies Go requests and sends a stable, ephemeral routing session without changing authentication", async () => {
  const { OpenCodeGoProvider } = await import(
    "../src/providers/OpenCodeGoProvider"
  );
  const fetch = vi
    .fn()
    .mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: " continuation" } }],
          }),
        ),
    );
  vi.stubGlobal("fetch", fetch);
  const go = {
    ...config,
    id: "opencode-go",
    clientName: "FlowType/test",
    headers: { "X-Project": "writing" },
  };
  await drain(new OpenCodeGoProvider(go));
  await drain(new OpenCodeGoProvider(go));
  const first = fetch.mock.calls[0][1].headers,
    second = fetch.mock.calls[1][1].headers;
  expect(first["User-Agent"]).toBe("FlowType/test");
  expect(first.Authorization).toBe("Bearer private");
  expect(first["X-Project"]).toBe("writing");
  expect(first["x-opencode-session"]).toBeTruthy();
  expect(first["x-opencode-session"]).toBe(second["x-opencode-session"]);
});
it("reports cached input as a subset without inflating input tokens", () => {
  expect(parseUsage({prompt_tokens:100, completion_tokens:12, prompt_tokens_details:{cached_tokens:60}})).toMatchObject({inputTokens:100, outputTokens:12, cachedInputTokens:60});
});

it('includes explicitly provided open notes only in the current provider request', async () => {
  const fetch=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{message:{content:' continue'}}]})));
  vi.stubGlobal('fetch',fetch);
  const provider=new OpenAICompatibleProvider(config);
  for await (const _ of provider.complete({prefix:'Current note',openNotesContext:JSON.stringify([{path:'Reference.md',text:'UNSAVED TEXT'}])})) {}
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.messages[1].content).toContain('UNSAVED TEXT');
  expect(body.messages[1].content).toContain('Reference.md');
  fetch.mockClear();
  for await (const _ of provider.complete({prefix:'Current note'})) {}
  expect(JSON.parse(fetch.mock.calls[0][1].body).messages[1].content).not.toContain('UNSAVED TEXT');
});

it('passes cursor and table column context to the configured provider', async () => {
  const fetch=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{message:{content:' Alice'}}]})));
  vi.stubGlobal('fetch',fetch);
  const provider=new OpenAICompatibleProvider(config);
  for await (const _ of provider.complete({prefix:'| Name |',suffix:' |',cursorContext:{characterColumn:8,markdownTableColumn:2}})) {}
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body.messages[1].content).toContain('"characterColumn":8');
  expect(body.messages[1].content).toContain('"markdownTableColumn":2');
});

it('updates only previous built-in writing prompts and preserves custom instructions', async () => {
  const {DEFAULT_SYSTEM_PROMPT,LEGACY_SYSTEM_PROMPT,PREVIOUS_WRITING_SYSTEM_PROMPT,migrateDefaultSystemPrompt}=await import('../src/completion/CompletionPrompt');
  expect(migrateDefaultSystemPrompt(LEGACY_SYSTEM_PROMPT)).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(migrateDefaultSystemPrompt(PREVIOUS_WRITING_SYSTEM_PROMPT)).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(migrateDefaultSystemPrompt('My custom writing style')).toBe('My custom writing style');
});
it('keeps OCTA DeepSeek reasoning controls and allowance in the adapter', async () => {
  const fetch=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{message:{content:' a grounded suggestion'}}]})));
  vi.stubGlobal('fetch',fetch);
  const provider=new OctaProvider({...config,model:'deepseek-v4.1-flash-1017'});
  expect(provider.minimumOutputTokens).toBe(1024);
  await drain(provider);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({reasoning_effort:'low',max_tokens:80});
  await drain(new OctaProvider({...config,model:'deepseek-v4.1-flash-1017',reasoningMode:'provider-default'}));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('reasoning_effort');
  expect(new OctaProvider({...config,model:'unknown-model'}).minimumOutputTokens).toBeUndefined();
});
it('uses the verified OCTA Qwen thinking switch with Low and preserves explicit modes', async () => {
  const fetch=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{message:{content:'hello'}}]})));
  vi.stubGlobal('fetch',fetch);
  for(const reasoningMode of ['auto','low','disabled','provider-default'] as const)
    await drain(new OctaProvider({...config,model:'qwen3.8-flash',reasoningMode}));
  const bodies=fetch.mock.calls.map(call=>JSON.parse(call[1].body));
  expect(new OctaProvider({...config,model:'qwen3.8-flash',reasoningMode:'low'}).minimumOutputTokens).toBe(1024);
  expect(new OctaProvider({...config,model:'qwen3.8-flash',reasoningMode:'disabled'}).minimumOutputTokens).toBeUndefined();
  expect(bodies[0]).toMatchObject({enable_thinking:true,reasoning_effort:'low',max_tokens:80});
  expect(bodies[1]).toMatchObject({enable_thinking:true,reasoning_effort:'low',max_tokens:80});
  expect(bodies[2]).toHaveProperty('enable_thinking',false);
  expect(bodies[2]).not.toHaveProperty('reasoning_effort');
  expect(bodies[3]).not.toHaveProperty('enable_thinking');
  expect(bodies[3]).not.toHaveProperty('reasoning_effort');
});

it('asks OCTA for a fresh reply and leaves other providers unchanged', async () => {
  const fetch=vi.fn().mockImplementation(async()=>new Response(JSON.stringify({choices:[{message:{content:' ok'}}]})));
  vi.stubGlobal('fetch',fetch);
  await drain(new OctaProvider({...config,reasoningMode:'provider-default'}));
  await drain(new OpenAICompatibleProvider(config));
  expect(JSON.parse(fetch.mock.calls[0][1].body).cache).toEqual({'no-cache':true});
  expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('cache');
});
