import type { ITranslator, TranslationBundle } from '@jupyterlab/translation';

/** Domain used by JupyterLab's translation catalog loader. */
export const TRANSLATION_DOMAIN = 'flowtype-notebook';

let bundle: TranslationBundle | undefined;

/**
 * Follow JupyterLab's active language. English is the source language and the
 * built-in fallback; adding a `flowtype-notebook` catalog is enough to localize
 * UI text without changing call sites.
 */
export function setTranslator(translator?: ITranslator | null): void {
  bundle = translator?.load(TRANSLATION_DOMAIN);
}

/** Translate a UI string. Never pass notebook content, prompts, or model output here. */
export function t(msgid: string, ...args: unknown[]): string {
  return bundle ? bundle.__(msgid, ...args) : msgid;
}

/** Translate a count-dependent UI string. */
export function tn(msgid: string, msgidPlural: string, count: number, ...args: unknown[]): string {
  return bundle ? bundle._n(msgid, msgidPlural, count, ...args) : count === 1 ? msgid : msgidPlural;
}
