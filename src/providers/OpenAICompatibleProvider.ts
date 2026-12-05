import {fitsContextWindow} from '../ContextBudget';
import {observeResponse} from '../utils/activity';
import { parseUsage } from "./usage";
import { traceId } from "../debug/DebugStore";
import {
  contextPrompt,
  DEFAULT_SYSTEM_PROMPT,
  GENERATION_SYSTEM_PROMPT,
} from "../completion/CompletionPrompt";
import { parseDelta, parseSSE } from "../utils/streaming";
import {
  CompletionProvider,
  CompletionRequest,
  CompletionUsage,
  ProviderConfig,
  ProviderError,
} from "./types";
export function validateConfig(config: ProviderConfig): void {
  try {
    const url = new URL(config.baseURL);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error();
  } catch {
    throw new ProviderError(
      "configuration",
      "Enter a valid HTTP(S) API base URL without credentials, query, or fragment.",
    );
  }
  if (!config.model.trim())
    throw new ProviderError("configuration", "Enter a model ID.");
  for (const [key, value] of Object.entries(config.headers)) {
    if (
      !key.trim() ||
      typeof value !== "string" ||
      /^(authorization|content-type|host|cookie)$/i.test(key)
    )
      throw new ProviderError(
        "configuration",
        "Custom headers must be strings and cannot override authorization, content type, host, or cookie.",
      );
  }
}
export class OpenAICompatibleProvider implements CompletionProvider {
  id: string;
  name: string;
  constructor(
    protected config: ProviderConfig,
    name = "OpenAI Compatible",
  ) {
    this.id = config.id;
    this.name = name;
  }
  get cacheKey():string {
    return JSON.stringify([this.id,this.config.baseURL,this.config.model,this.config.temperature,this.config.streaming,this.config.reasoningMode??'provider-default']);
  }
  protected requestHeaders(): Record<string, string> {
    return this.config.headers;
  }
  protected requestParameters(): Record<string, unknown> {
    if (this.config.reasoningMode === "low") return { reasoning_effort: "low" };
    if (this.config.reasoningMode === "disabled")
      return { reasoning_effort: "none" };
    return {};
  }
  async agentBridge(privacy?:import('../privacy/PII').PiiSession,onActivity?:()=>void):Promise<import('./types').AgentConnection> {const {createAgentConnection}=await import('./PiOpenAITransport');return createAgentConnection(this.config,this.requestHeaders(),this.requestParameters(),privacy,onActivity);}
  async *complete(request: CompletionRequest): AsyncGenerator<string> {
    const id = request.traceId ?? traceId();
    const started = Date.now();
    let usage: CompletionUsage | undefined;
    let visibleCharacters = 0;
    let firstVisibleMs: number | undefined;
    let finishReason: unknown;
    const debug = (stage: string, data: unknown) =>
      this.config.debug?.(stage, data, id);
    try {
      this.config.checkAuthentication?.();
      validateConfig(this.config);
      const headers: Record<string, string> = {
        ...this.requestHeaders(),
        "Content-Type": "application/json",
      };
      if (this.config.apiKey)
        headers.Authorization = `Bearer ${this.config.apiKey}`;
      const endpoint = `${this.config.baseURL.replace(/\/+$/, "")}/chat/completions`;
      const body = {
        model: this.config.model,
        messages: [
          {
            role: "system",
            content:
              request.systemPrompt ||
              (request.prompt !== undefined
                ? GENERATION_SYSTEM_PROMPT
                : DEFAULT_SYSTEM_PROMPT),
          },
          {
            role: "user",
            content:
              request.prompt ?? contextPrompt(request.prefix, request.suffix, request.openNotesContext, request.editableRegion, request.cursorContext),
          },
        ],
        stream: this.config.streaming,
        max_tokens: request.maxTokens ?? 80,
        temperature: this.config.temperature,
        ...this.requestParameters(),
      };
      if(!fitsContextWindow(body.messages,body.max_tokens,this.config.contextWindow))throw new ProviderError("configuration","Estimated prompt plus output exceeds the configured model context window. Reduce context/output or correct the model window setting.");
      debug("request.sent", {
        provider: this.id,
        method: "POST",
        endpoint,
        body,
      });
      let response: Response;
      try {
        this.config.onRequest?.();
        response = observeResponse(await fetch(endpoint, {
          method: "POST",
          headers,
          signal: request.signal,
          body: JSON.stringify(body),
        }),request.onActivity);
      } catch (e) {
        if (request.signal?.aborted) throw e;
        throw new ProviderError(
          "network",
          "Network error while contacting the provider.",
        );
      }
      debug("response.headers", {
        status: response.status,
        contentType: response.headers.get("content-type"),
        requestId: response.headers.get("x-request-id"),
        elapsedMs: Date.now() - started,
      });
      if (!response.ok) {
        if (this.config.debug && (this.config.captureDetails?.() ?? true)) {
          const text = await response.text();
          let body: unknown = text;
          try {
            body = JSON.parse(text);
          } catch {
            /* Keep error text for diagnosis. */
          }
          debug("response.error", { status: response.status, body });
        }
        if (response.status === 401 || response.status === 403){
          this.config.onAuthenticationError?.(response.status);
          throw new ProviderError(
            "authentication",
            response.status===401?"API key rejected. It may be invalid or expired. Update it in FlowType Notebook Settings.":"Provider access denied. Check your key, model permissions and account access.",
            response.status,
          );
        }
        if (
          response.status === 404 ||
          response.status === 400 ||
          response.status === 422
        )
          throw new ProviderError(
            "model",
            "Model or request unsupported. Check the model ID and endpoint.",
          );
        if (response.status === 429)
          throw new ProviderError(
            "rate-limit",
            "Provider rate limit or quota reached.",
          );
        throw new ProviderError(
          "http",
          `Provider returned HTTP ${response.status}.`,
        );
      }
      if (!this.config.streaming) {
        try {
          const text = await response.text();
          const json = JSON.parse(text) as {
            choices?: Array<{ message?: { content?: unknown } }>;
          };
          debug("response.json", json);
          usage = parseUsage((json as { usage?: unknown }).usage);
          finishReason = (json.choices?.[0] as { finish_reason?: unknown })
            ?.finish_reason;
          const message = json.choices?.[0]?.message;
          const content = message?.content;
          const reasoning = (message as { reasoning_content?: unknown })
            ?.reasoning_content;
          if (
            typeof content !== "string" &&
            !(content == null && typeof reasoning === "string")
          )
            throw new Error();
          visibleCharacters = typeof content === "string" ? content.length : 0;
          if (visibleCharacters > 0) firstVisibleMs = Date.now() - started;
          yield typeof content === "string" ? content : "";
          return;
        } catch (error) {
          if (request.signal?.aborted) throw error;
          throw new ProviderError(
            "malformed",
            "The provider returned a malformed response.",
          );
        }
      }
      if (!response.body)
        throw new ProviderError(
          "malformed",
          "The provider returned an empty streaming response.",
        );
      let valid = false;
      for await (const data of parseSSE(response.body)) {
        let payload: unknown = data;
        try {
          payload = JSON.parse(data);
          const chunk = payload as {
            usage?: unknown;
            choices?: Array<{ finish_reason?: unknown }>;
          };
          usage = parseUsage(chunk?.usage) ?? usage;
          finishReason = chunk?.choices?.[0]?.finish_reason ?? finishReason;
        } catch {
          /* Non-JSON data is validated below by parseDelta. */
        }
        if (this.config.captureDetails?.() ?? true)
          debug("response.sse", { elapsedMs: Date.now() - started, payload });
        if (data === "[DONE]") break;
        const chunk = parseDelta(data);
        valid = true;
        if (chunk) {
          firstVisibleMs ??= Date.now() - started;
          visibleCharacters += chunk.length;
          yield chunk;
        }
      }
      if (!valid)
        throw new ProviderError(
          "malformed",
          "The provider returned an empty or malformed streaming response.",
        );
    } catch (error) {
      debug(request.signal?.aborted ? "request.cancelled" : "request.error", {
        kind: error instanceof ProviderError ? error.kind : "transport",
        message:
          error instanceof ProviderError
            ? error.message
            : "Transport failed or request was cancelled.",
        elapsedMs: Date.now() - started,
      });
      throw error;
    } finally {
      if (usage) this.config.onUsage?.(usage);
      debug("response.summary", {
        visibleCharacters,
        firstVisibleMs,
        finishReason,
        usage,
        reasoningBudgetExhausted:
          visibleCharacters === 0 &&
          finishReason === "length" &&
          (usage?.reasoningTokens ?? 0) > 0,
      });
      debug("request.finished", {
        elapsedMs: Date.now() - started,
        aborted: request.signal?.aborted ?? false,
      });
    }
  }
}
