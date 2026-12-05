import { LabIcon } from '@jupyterlab/ui-components';

/** Minimal monochrome glyph for the native cell toolbar. */
export const FLOWTYPE_GLYPH_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
  <g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
    <path d="M2 2.5h4m-2 0v11m-2 0h4"/>
    <path d="M11 1.5Q11.8 5 15 5.8Q11.8 6.5 11 10Q10.2 6.5 7 5.8Q10.2 5 11 1.5Z" fill="currentColor" stroke="none"/>
    <circle cx="6.8" cy="11.2" r=".9" fill="currentColor" stroke="none"/>
  </g>
</svg>`;

export const flowTypeGlyphIcon = new LabIcon({ name: 'flowtype:glyph', svgstr: FLOWTYPE_GLYPH_SVG });

/** Monochrome glyph for the native 16px cell-toolbar icon slot. */
export function flowTypeGlyph(size = 16): HTMLElement {
  const node = flowTypeGlyphIcon.element({ width: `${size}px`, height: `${size}px` });
  node.classList.add('ft-glyph-icon');
  node.setAttribute('aria-hidden', 'true');
  return node;
}
