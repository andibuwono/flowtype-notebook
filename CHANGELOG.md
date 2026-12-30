# Changelog

## 0.2.1

- Ask with Direct no longer rejects a complete reply that lists its new cells separately, when their place is clear. This happened most when one request wrote a large module with notes and tests.
- A stray quote or backtick after a complete reply no longer causes an error. A reply that was cut off is still rejected.

## 0.2.0

- New look for Ask, Explain, suggestions, settings and history that follows the JupyterLab theme, with separate icons for Ask and Explain.
- Changes stream in place, line by line, in cells and in files. With several cells, apply or discard each one or all together.
- Settings has one window with Connection, Privacy, Guidance, Usage and History. View a connection without switching to it.
- Undo the latest change from its message, and go to a changed cell from History.
- Phones and short screens get a compact 36px touch layout, icon-only headers, bottom-docked actions and buttons that stay in reach. The FlowType FAB and brand glyph are centered, keyboard insets only apply to focused editing, and saving a connection key returns the prompt without leaving a failure banner behind.
- Ask and Explain use focus-aware fisheye vertical carousels on desktop and mobile: the active dot and its neighbors expand while distant dots compress; rails stay content-sized and scroll internally when needed. Explain is read-only with a follow-up field, per-cell summaries and cited-cell jumps; Fix/Change actions were removed from Explain.
- Ask change review is consistent across single-cell, multi-cell and multi-chunk files: diff in place, chunk/cell cards, collapsed unchanged gaps in files, line numbers, docked Discard/Apply actions, Refine states and no duplicate diff in the card/sheet. Cell progress pills show while Ask is working and clear as soon as the result is ready; desktop Go to cell places the card under the target cell and Back to review returns it to the selected cells.
- Settings Connection/Privacy/Guidance match the mobile preview: row-level Rename/Remove, full-width Add connection, Remember key/Check connection, Privacy preset editing with Reset to default, nested Guidance skill Presets, compact mobile Usage rows, and History empty state copy.
- Mobile multi-cell selection uses the shared accept icon for its check marks instead of a text glyph.
- Companion files reuse the file-editor review card, with Explain, chunk summaries, Back to review and rollback errors.
- The native JupyterLab status bar shows FlowType unavailable for read-only documents.
- Refine now continues from the change you are reviewing. Before, notebooks sent only the earlier request, so parts you wanted to keep could change.
- Ask and Explain follow new, shorter instructions: do what was asked, fix the cause, keep names other cells use, and say when something was not sent.
- Files have a context switch: selected lines only (the default), earlier lines, nearby lines or the whole file.
- With a text selection inside a cell, the context switch now also covers the rest of that cell.
- Each proposed cell shows a short reason for the change.
- Replies that skip an unchanged cell, or add harmless extra fields, no longer fail.
- Suggestions on indented blank lines keep the right Python indentation.

## 0.1.5

- Skill and preference drafts now mask private terms containing quotes and restore them in streamed responses.
- FlowType only requests placeholder preservation when a request contains masked values. If a draft contains a damaged placeholder, the editor explains the failure and lets you retry.

## 0.1.4

- Create and refine skills and preferences with the connection and model shown beside the AI action. Drafts use the current Completion settings, including unsaved edits and the configured maximum output tokens.
- Guidance drafting now explains provider failures, empty responses, and invalid drafts so you can correct the connection or retry.

## 0.1.3

- Review edits in notebooks and shell files with floating actions and navigation between changed cells.
- Configure provider and completion options together per connection. Manage masking rules from a saved list, toggle built-in rules, and test patterns locally.
- Add editable data science and pipeline skills from presets, and create or refine guidance with a reviewed AI draft.
- Explore request activity across the last 14 UTC days in four six-hour bands. Existing lifetime totals are preserved.

## 0.1.2

Update the editor and Pi dependencies and refresh the release tooling.

## 0.1.1

Build the prebuilt JupyterLab extension with the supported Jupyter builder and locked core metadata.

## 0.1.0 · Initial release

FlowType Notebook brings inline completion, reviewed edits, and explanations to JupyterLab 4.4–4.x.

- **Notebook editing.** Accept streamed code or Markdown suggestions, ask for changes across selected cells, and inspect the diff before applying. Explanations link back to the cells they discuss. Session history lets you inspect and revert applied edits.
- **Standalone files.** Use inline completion, Ask, and Explain in Python, Markdown, and plain-text editors. Selections cover whole lines, and the review follows the source as you scroll.
- **Python helpers.** Propose a sibling module and requirements changes together with the notebook edits that use them. Review and undo the group as one operation.
- **Connections and privacy.** Connect directly to a supported provider or an OpenAI-compatible endpoint. Configure privacy masking, track reported token usage by connection, and choose an inline reasoning setting independently of Ask.
