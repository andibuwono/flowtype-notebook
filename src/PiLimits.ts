export const PI_MAX_REQUESTS=10;
export const PI_MAX_TOOLS=16;
/** Leave a fallback reserve when the gateway omits usage; reuse verified unspent tokens otherwise. */
export function piTurnAllowance(remaining:number,finalTurn:boolean):number {
 return finalTurn?remaining:Math.max(1,Math.floor(remaining*.75));
}
