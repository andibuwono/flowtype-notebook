/** Phones, including phones held sideways. Keep in step with the media queries in style/. */
export const COMPACT='(max-width:700px),(max-height:500px) and (pointer:coarse)';
export const isCompact=():boolean=>matchMedia(COMPACT).matches;
export const reducedMotion=():boolean=>matchMedia('(prefers-reduced-motion: reduce)').matches;
