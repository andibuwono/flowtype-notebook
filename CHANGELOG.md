# Changelog

## Unreleased

- New look for Ask, Explain, suggestions, settings and history that follows the JupyterLab theme, with separate icons for Ask and Explain.
- Changes stream in place, line by line, in cells and in files. With several cells, apply or discard each one or all together.
- Settings has one window with Connection, Privacy, Guidance, Usage and History. View a connection without switching to it.
- Undo the latest change from its message, and go to a changed cell from History.
- Phones and short screens get a compact 36px touch layout, icon-only headers, bottom-docked actions and buttons that stay in reach. The FlowType FAB and brand glyph are centered, keyboard insets only apply to focused editing, and saving a connection key returns the prompt without leaving a failure banner behind.
- Explain is read-only with a follow-up field and a vertical per-cell summary carousel (clickable dots on phones, arrows and matching summary cards on desktop). Cited-cell jumps show the cell summary and a working citation switcher; Fix/Change actions were removed from Explain.
- Ask change review is consistent across single-cell, multi-cell and multi-hunk files: diff in place, strip/list navigation, collapsed unchanged gaps in files, line numbers, docked Discard/Apply actions, and no duplicate diff in the mobile sheet. Single-cell/multi-cell and desktop/mobile review controls are aligned with the previews.
- Settings Connection/Privacy/Guidance match the mobile preview: row-level Rename/Remove, full-width Add connection, Remember key/Check connection, Privacy preset editing with Reset to default, and nested Guidance skill Presets.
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
