# Changelog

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
