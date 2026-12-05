import { OpenAICompatibleProvider } from "./OpenAICompatibleProvider";
import { ProviderConfig } from "./types";
export class OpenRouterProvider extends OpenAICompatibleProvider {
  constructor(config: ProviderConfig) {
    super(config, "OpenRouter");
  }
}
