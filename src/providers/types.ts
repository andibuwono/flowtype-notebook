import type {StreamFn} from '@earendil-works/pi-agent-core';
import type {Model,Usage as PiUsage} from '@earendil-works/pi-ai';
import type {PiiSession} from '../privacy/PII';
export interface AgentPolicy {systemPrompt:string;prompt:string;tools:{name:string;description:string;parameters:unknown}[];maxRequests:number;maxTokens:number;maxTools?:number}
export interface AgentConnection {model:Model<any>;streamFn:StreamFn;restore:(text:string)=>string;restoreValue:<T>(value:T)=>T;close:()=>void;record?:(usage:PiUsage)=>void;failure?:()=>ProviderError|undefined;
 authorize?:(policy:AgentPolicy)=>void;approveTurn?:(tokens:number,signal:AbortSignal)=>void;
 authorizeTool?:(id:string,name:string,args:unknown)=>Promise<void>;recordToolResult?:(id:string,content:readonly {type:string;text?:string}[])=>void;
 remainingOutput?:()=>Promise<number>;
}
import type { DebugSink } from "../debug/DebugStore";
import type { CursorContext } from '../completion/CompletionContext';
export interface CompletionRequest {
  traceId?: string;
  prompt?: string;
  prefix: string;
  suffix?: string;
  /** Optional, explicitly enabled open-editor context, already bounded. */
  openNotesContext?: string;
  editableRegion?: { text: string; cursor: number };
  cursorContext?: CursorContext;
  systemPrompt?: string;
  maxTokens?: number;
  signal?: AbortSignal;
  onActivity?:()=>void;
}
export interface CompletionProvider {
  id: string;
  name: string;
  /** Stable public configuration identity; omit to disable client caching. */
  cacheKey?: string;
  /** Optional output allowance for models sharing their cap with reasoning. Never overrides user limits. */
  minimumOutputTokens?: number;
  agentBridge?(privacy?:PiiSession,onActivity?:()=>void):Promise<AgentConnection>;
  complete(request: CompletionRequest): AsyncIterable<string>;
}
export type ReasoningMode = "auto" | "provider-default" | "low" | "disabled";
export interface CompletionUsage {
  inputTokens: number;
  outputTokens: number;
  reasoningTokens?: number;
  cachedInputTokens?: number;
}
export interface ProviderConfig {
  onAuthenticationError?:(status:number)=>void;
  checkAuthentication?:()=>void;
  contextWindow?:number;
  id: string;
  baseURL: string;
  apiKey: string;
  model: string;
  headers: Record<string, string>;
  clientName?: string;
  temperature: number;
  streaming: boolean;
  debug?: DebugSink;
  captureDetails?: () => boolean;
  reasoningMode?: ReasoningMode;
  onRequest?:()=>void;
  onUsage?: (usage: CompletionUsage) => void;
}
export type ProviderErrorKind =
  | "authentication"
  | "model"
  | "rate-limit"
  | "network"
  | "malformed"
  | "configuration"
  | "http";
export class ProviderError extends Error {
  constructor(
    public kind: ProviderErrorKind,
    message: string,
    public status?:number,
  ) {
    super(message);
    this.name = "ProviderError";
  }
}
