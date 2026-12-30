import { OpenAICompatibleProvider } from "./OpenAICompatibleProvider";
import { ProviderConfig, ProviderError } from "./types";
export class OctaProvider extends OpenAICompatibleProvider {
  constructor(config: ProviderConfig) {
    super(config, "Telkomsel OCTA");
  }
  get minimumOutputTokens(): number | undefined {
    const model=this.config.model.split('/').pop()?.toLowerCase();
    const mode=this.config.reasoningMode ?? 'auto';
    return model==='deepseek-v4.1-flash-1017' || (model==='qwen3.8-flash' && (mode==='auto' || mode==='low')) ? 1024 : undefined;
  }
  protected requestParameters(): Record<string, unknown> {
    return {
      // OCTA can replay a cached stream with missing, reordered or duplicated text.
      cache: { "no-cache": true },
      ...this.reasoningParameters(),
      ...(this.config.streaming
        ? { stream_options: { include_usage: true } }
        : {}),
    };
  }
  private reasoningParameters(): Record<string, unknown> {
    const mode = this.config.reasoningMode ?? "auto";
    if (mode === "provider-default") return {};
    const model = this.config.model.split("/").pop()!.toLowerCase();
    // OCTA rejects reasoning_effort alone for this route. Enabling thinking
    // explicitly was verified against the gateway; provider-default opts out.
    if (model === 'qwen3.8-flash' && (mode === 'auto' || mode === 'low'))
      return { enable_thinking: true, reasoning_effort: 'low' };
    if (model === 'qwen3.8-flash' && mode === 'disabled')
      return { enable_thinking: false };
    // GLM 5.3 requires thinking. Never send an unsupported disable flag.
    if (/^glm-5\.3(?:-|$)/.test(model)) {
      if (mode === "disabled")
        throw new ProviderError(
          "configuration",
          "GLM 5.3 requires reasoning. Choose Automatic or Low, or use a model that supports disabling reasoning.",
        );
      return { thinking: { type: "enabled" }, reasoning_effort: "low" };
    }
    if (
      /^glm-(?:4\.[567]|5(?:\.[12])?)(?:-|$)/.test(model) &&
      (mode === "auto" || mode === "disabled")
    )
      return { thinking: { type: "disabled" } };
    // Evaluated directly against this OCTA model. Keep the control isolated here;
    // provider-default still opts out, and unknown models retain their defaults.
    if (model === "deepseek-v4.1-flash-1017" && mode === "auto")
      return { reasoning_effort: "low" };
    // Unknown models retain their provider defaults; a gateway may ignore controls.
    return mode === "auto" ? {} : super.requestParameters();
  }
}
