# Develop FlowType Notebook

Use Node.js 22 and Python 3.11 or newer for development. Run commands from this repository root. The Python package is a prebuilt JupyterLab extension. The extension itself lives in TypeScript.

For AI-assisted changes, follow the repository [agent instructions](AGENTS.md).

## Build and verify

```sh
python -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/requirements-release.txt
npm ci
npm test
npm run build
python scripts/check-release.py
python -m build --no-isolation
python scripts/check-dist.py
python -m twine check --strict dist/*
```

The frontend build runs `jupyter-builder build` with the core metadata installed by `npm ci`. To use a builder outside the active environment, set `JUPYTER_BUILDER_EXECUTABLE` to its executable path.

On Windows activate the virtual environment with its Scripts activation script. Install the wheel into the environment running JupyterLab and refresh the browser after restarting. Rebuild the frontend before rebuilding the wheel after a TypeScript change. The packaging hook reuses an existing frontend build.

## Where to make changes

| Area | Entry points |
| --- | --- |
| Inline completion | `src/index.ts` registers the Jupyter integration. `src/inline.ts` manages requests and cancellation. `src/completion/` builds the prompt, fits output around the cursor and validates Python. |
| Ask and Explain | `src/ManagedAsk.ts` owns the card. `src/PiAsk.ts` coordinates Pi requests. `src/AskEdits.ts` validates proposed changes. `src/ExplainCarousel.ts` owns per-cell summaries and the vertical Explain carousel. |
| Connections and privacy | `src/config.ts`, `src/providers/`, `src/privacy/` and `schema/plugin.json`. Keep profile serialization and the settings form in sync. |
| Files and multi-hunk review | `src/FileEditorAsk.ts`, `src/FileDiff.ts`, `src/FileAskAnchor.ts`, `src/FileReview.ts`, `src/CompanionFiles.ts`, `src/FileEditorCompanion.ts`. |
| Notebook presentation | `src/ui.ts`, `src/CursorCue.ts`, `src/ViewportInset.ts` and `style/`. Verify keyboard, touch and desktop behavior in the notebook. |

## Browser regression checks

In a shell with Python Playwright and Chromium installed, generate a disposable fixture token and start the server in the background. Use the Python environment containing the built extension for the server and the environment containing Playwright for the smoke scripts.

```sh
export FLOWTYPE_TEST_TOKEN="$(python -c 'import secrets; print(secrets.token_hex(32))')"
python scripts/serve-test.py &
# Once the fixture is listening on localhost port 18889:
python scripts/inline-engine-smoke.py
fg  # Stop the fixture with Ctrl+C.
unset FLOWTYPE_TEST_TOKEN
```
The smoke test uses synthetic API responses. Stop the fixture when finished. Additional checks:

- `scripts/ask-streaming-smoke.py` — streamed Ask/Explain, validation, stop and error paths.
- `scripts/file-editor-smoke.py` — desktop and `FLOWTYPE_PHONE=1` file Ask/Explain/apply.
- `scripts/file-context-smoke.py` — other file text is sent only after choosing it; also `FLOWTYPE_PHONE=1`.
- `scripts/companion-files-smoke.py` — companion module + requirements + cell review/apply/undo (delete `helpers.py` / `requirements.txt` on the fixture first).
- `scripts/inline-engine-smoke.py`, `scripts/kernel-hints-smoke.py` — inline suggestion flows.
- Design previews: `node design/build.mjs`; keep `design/blocks.html` and `design/block-mobile.html` 1:1 with implementation. `design/` and `ui-artifacts/` are local development references only and stay ignored.

Local-only `HANDOVER.md` (ignored) tracks current test server ports, wheel hash and pending work for this workspace; it is not part of the repository or release candidate.

Keep the native completion menu usable while a FlowType Notebook ghost is visible. Test Tab → Esc → Alt+Enter, Enter on an indented blank line, and acceptance before existing whitespace. Check the accepted cell text and undo behavior alongside the ghost.

## Next development

The next quality experiment is a small comparison of OCTA Qwen with inline reasoning disabled versus automatic reasoning. Hold the delay at 500 ms. Use the same pandas filter, Python function and Markdown summary in both modes. Record time to first visible text, accepted cell text and reported token usage. Existing automated tests verify the outgoing flags. The latency benefit has yet to be measured.

For a release, choose the GitHub owner and repository, configure Trusted Publishing and validate the wheel using [RELEASING.md](RELEASING.md).
