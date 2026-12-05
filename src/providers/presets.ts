export type ProviderId =
  | "octa"
  | "opencode-go"
  | "openrouter"
  | "openai-compatible"
  | "openai"
  | "deepseek"
  | "groq"
  | "together"
  | "xai";
export const PRESETS: Record<
  ProviderId,
  { name: string; baseURL: string; model: string }
> = {
  octa: {
    name: "Telkomsel OCTA",
    baseURL: "https://octa.telkomsel.com/v1",
    model: "glm-5.3-flash",
  },
  "opencode-go": {
    name: "OpenCode Go",
    baseURL: "https://opencode.ai/zen/go/v1",
    model: "deepseek-v4.1-flash",
  },
  openrouter: {
    name: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4o-mini",
  },
  "openai-compatible": { name: "OpenAI Compatible", baseURL: "", model: "" },
  openai: {
    name: "OpenAI",
    baseURL: "https://api.openai.com/v1",
    model: "gpt-4o-mini",
  },
  deepseek: {
    name: "DeepSeek",
    baseURL: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
  },
  groq: {
    name: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    model: "llama-3.1-8b-instant",
  },
  together: {
    name: "Together AI",
    baseURL: "https://api.together.xyz/v1",
    model: "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo",
  },
  xai: { name: "xAI", baseURL: "https://api.x.ai/v1", model: "grok-3-mini" },
};
