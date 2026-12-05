export const MAX_ASK_CONTEXT=1_000_000;
export const MAX_MODEL_WINDOW=2_097_152;
export const DEFAULT_MODEL_WINDOW=128_000;
/** Lightweight estimates, not a substitute for the selected provider's tokenizer. */
export function estimatedTokens(value:unknown):number{return Math.ceil((JSON.stringify(value)??'').length/4);}
export function askReferenceBudget(settings:{contextWindow:number;maxTokens:number;askContextTokens:number},fixed:unknown,extraTokens=0):number{
 const reserve=4096+Math.ceil(settings.contextWindow*.05);
 return Math.max(0,Math.min(settings.askContextTokens,settings.contextWindow-settings.maxTokens-reserve-extraTokens-estimatedTokens(fixed)));
}
/** Validate the final masked wire payload, including Pi tool/history overhead. */
export function fitsContextWindow(payload:unknown,outputTokens:number,window?:number):boolean{
 return window===undefined||estimatedTokens(payload)+outputTokens+256<=window;
}
export function assertAskFits(payload:unknown,settings:{contextWindow:number;maxTokens:number},reserve=Math.min(2048,Math.floor(settings.contextWindow*.15))):void {
 const input=estimatedTokens(payload)+reserve;
 if(input+settings.maxTokens>settings.contextWindow)throw new Error(`Selection and context need about ${input.toLocaleString('en-US')} input tokens plus ${settings.maxTokens.toLocaleString('en-US')} output tokens; this connection allows ${settings.contextWindow.toLocaleString('en-US')}. Select fewer cells, reduce context, or correct Context window in this connection's settings.`);
}
