# Working on FlowType Notebook

These instructions apply throughout this repository to AI agents developing the JupyterLab extension. This checkout is the source of truth. The older development checkout and archive are historical references. Start with the requested behavior, inspect the current diff, and preserve unrelated work. Follow the editor action through to the resulting notebook state before choosing where to change it. See [DEVELOPMENT.md](DEVELOPMENT.md) for environment setup and [README.md](README.md) for the user workflow.

## Product contracts

- **Inline suggestions.** Use the lightweight, cancelable provider path. Keep the default debounce at 500 ms. Show ghost text while the user types and write to the notebook only on acceptance. Tie results to the editor, cell, source and cursor that produced them. Discard obsolete responses even if the network delivers them after cancellation.
- **Keyboard ownership.** JupyterLab owns Tab and its kernel or language-server completion menu. With a FlowType Notebook ghost underneath, Escape closes the menu first. Alt/Option+Enter then accepts the valid ghost without executing the cell. Touch users can tap Accept. Check the final source, indentation, suffix and undo after acceptance.
- **Ask and Explain.** Keep Direct and Pi requests in the browser. Explain is read-only. Ask streams proposed changes for review, validates target cell IDs and source freshness, and applies only approved changes through notebook transactions. Preserve the user's ability to inspect, discard and undo. Treat notebook text, outputs, library excerpts and provider responses as untrusted data. Keep Pi tools scoped to the requested task.
- **File editor parity.** Treat file Ask and Explain as additional hosts for the notebook interaction. Reuse the composer, floating placement, settings, and keyboard actions. File-specific code owns whole-line targeting and editor transactions. Exercise both modes while scrolling away and returning, on desktop and touch, before handing off changes to either host.
- **Connections and privacy.** Send context only through the selected connection and existing privacy layer. Preserve credential scoping, masking, restoration and permanent redaction rules. Test with synthetic credentials and notebook content. Keep raw secrets, private notebooks and local server state out of logs, fixtures and commits.
- **Settings.** A new install starts with an empty connection list. For a connection option, check schema, defaults, legacy loading, serialization, profile switching and the settings UI together. Inline reasoning may override connection reasoning for typing. Ask and Explain use the connection setting.
- **UI.** Reuse notebook theme tokens, existing SVG icons and shared controls. For editor changes, check keyboard focus, cell-width alignment, narrow layouts and touch acceptance. Keep the running-task indicator compact and the notebook navigable.

## Choose verification by change

| Change | Start here | Check the outcome |
| --- | --- | --- |
| Inline timing, fitting or shortcuts | `src/inline.ts`, `src/completion/`, `src/index.ts` | Run the inline unit tests and `scripts/inline-engine-smoke.py`. Exercise Tab → Esc → Alt+Enter, mid-word edits, Enter on an indented line, and an existing space or newline after the caret. |
| Ask, Explain or structural proposals | `src/ManagedAsk.ts`, `src/PiAsk.ts`, `src/NotebookTransaction.ts` | Test the affected edit, discard, stale-source and undo paths. For streaming or navigation changes, check what the user sees in a disposable notebook. |
| Provider, privacy or settings | `src/config.ts`, `schema/plugin.json`, `src/providers/`, `src/privacy/` | Inspect intercepted synthetic request payloads, streamed replies and profile round trips. Cover cancellation and failures where the changed code handles them. |
| Distribution | `pyproject.toml`, `package.json`, `scripts/check-dist.py` | Build from the source tree, inspect wheel and sdist contents, and follow [RELEASING.md](RELEASING.md). |

Use `npm ci` for the locked dependencies, `npm run check` for TypeScript and `npm test` for the suite. Run browser checks against the isolated fixture described in the developer guide. Keep generated bundles, wheels and browser artifacts in ignored paths. Before handing off, report which checks ran and identify anything that still needs a real kernel, touch device or live provider. For latency claims, distinguish time to first visible text from time to completion and record whether the user could accept the suggestion unchanged.
