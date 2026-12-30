# FlowType design system

Status: Look B, "Modern Jupyter", is approved and used by the extension. Interactive previews are kept in the local, ignored `design/` folder and are not part of the repository.

## One rule

**Corners follow JupyterLab. Only panels that float above the code are rounded.**

| Layer | Examples | Shape |
| --- | --- | --- |
| Code | cells, diffs, ghost text | JupyterLab radius (2px), code font, no shadow |
| Controls | buttons, fields, list items | JupyterLab radius (2px) |
| Floating | Ask, Explain, menus, messages, settings | 6px and one soft shadow |

## Rules

- **Color:** only `--jp-*` theme values, through the roles in `style/tokens.css`. Blue means action or selection. Green and red mean added and removed, success and problem.
- **Type:** 11, 13, 15 and 18px. Regular and semibold. Sentence case; no capitals for labels.
- **Space:** 4, 8, 12, 16 and 24px. On desktop, buttons are 24px (like JupyterLab's toolbar; its dialog buttons are 32px), fields 28px (same as JupyterLab) and panel headers 32px. On touch screens, every control is 36px.
- **Actions:** one filled button per surface, at the bottom right. With several cells, each changed cell also has quiet Discard and Apply buttons, and the filled button becomes Apply all. With one cell, do not repeat the buttons above the diff or in the mobile sheet. Added or deleted cells apply together, so they have no buttons of their own. Multi-hunk files show collapsed unchanged gaps and a change strip; Discard change/Apply change act on the file change while the strip navigates hunks.
- **Words:** Accept and Dismiss for suggestions, Apply and Discard for Ask, Remove for saved items, Try again after a problem.
- **Brand:** the FlowType mark identifies FlowType: panel headers, the cell toolbar button, Settings and History. It is blue in panel headers and grey in the cell toolbar, like the icons next to it. It never stands for an action, so Ask and Explain have their own icons.
- **Icons:** use the FlowType pack in FlowType surfaces, one icon per meaning. Keep JupyterLab's own icons in JupyterLab's toolbars and menus. Icon-only buttons need an accessible name.
- **Phones:** panel headers use icons only, and the selected tab keeps its word if the panel is wider than 300px. Controls are 36px, headers/tabs 40px; Apply, Discard, Accept, Dismiss and Save always keep their words. Vertical dots/arrows switch review and citation cells; desktop keeps equivalent arrows and carousels.
- **Motion:** 120ms for feedback, 180ms for a panel opening, a slow pulse while waiting, and one 900ms ring on changed cells. No motion on ghost text, streamed text or scrolling. Everything stops with reduced motion.

## Streaming

- Text appears where the final result will stay. Never stream into one box and swap to another.
- **Suggestion:** a small pulsing dot, then ghost text. Accept and Dismiss appear when the text is complete.
- **Ask:** the diff grows line by line in the cell. Existing lines not reached yet stay neutral, never red. Apply appears only after the whole change is checked.
- **Explain:** formatted text grows in the panel. Finishing does not redraw it. Each selected cell also has a short summary in a vertical carousel; desktop and mobile use the same controls and summary note when jumping to a cited cell.
- Stop sits where Apply or Follow up will appear. Do not scroll the notebook if the person has scrolled.
- Screen readers hear the start and the end, not every word.

## Files

- [`style/tokens.css`](../style/tokens.css): values and roles.
- [`style/components.css`](../style/components.css): shared components.
- [`src/icons/paths.json`](../src/icons/paths.json): the icon source, 34 original icons on a 24px grid with a 2px line.
