import type {IRenderMime} from '@jupyterlab/rendermime';

// AI output gets a smaller policy than ordinary trusted notebook content.
// No attributes: this also excludes CSS, URLs, event handlers, app commands,
// names/IDs and classes that could impersonate application controls.
const tags=['p','br','hr','h1','h2','h3','h4','h5','h6','blockquote','pre','code',
  'em','strong','b','i','u','s','del','sup','sub','mark','span','div',
  'ul','ol','li','dl','dt','dd','table','thead','tbody','tfoot','tr','th','td','caption','a'];

export function sanitizeModelHtml(html:string,sanitizer:IRenderMime.ISanitizer):string {
  return sanitizer.sanitize(html,{allowedTags:[...tags],allowedAttributes:{},allowedStyles:{}});
}

/** Preserve the original source visibly when rich content cannot be rendered
 * safely. Detection controls presentation only; the allowlist enforces safety.
 */
export function needsPlainModelPreview(html:string):boolean {
  return /<\s*(?:img|picture|source|audio|video|track|iframe|frame|object|embed|svg|math|script|style|link|base|meta|form|input|button|select|textarea|details|summary)\b|\s(?:href|src|srcset|poster|style|on[a-z]+|data-commandlinker-[\w-]+|data-trust-command)\s*=/i.test(html);
}
