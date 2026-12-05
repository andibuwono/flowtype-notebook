/** Observe actual incoming bytes, including reasoning/tool deltas and SSE keepalives, without logging content. */
export function observeResponse(response:Response,activity?:()=>void):Response {
 if(!activity)return response;
 activity();if(!response.body)return response;
 const body=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){if(chunk.byteLength)activity();controller.enqueue(chunk);}}));
 return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
}
