# Live quality cases for Ask and Explain

72 synthetic cases for Direct, 64 of them also for Pi. They run the extension's own request building, parsing and Pi code against a real model. Run them before and after changing `src/AskPrompts.ts`. A run costs provider tokens (about 140 requests for one pass) and is not part of CI.

- `cases.ts`: the cases. Synthetic content only. Never add a real notebook, name, path or key.
- `run.ts`: builds the request, reads the reply and grades it. Finished Python is executed where possible.
- `sandbox.py`: runs that Python with Landlock (Linux). It reads only the interpreter and libraries, writes one work folder and has no network through `unshare -rn`. Run model-written code only this way.

```sh
export EVAL_GATEWAY=http://127.0.0.1:18880/v1   # A local gateway that holds the real key
export EVAL_TOKEN=...                           # The gateway's throwaway token, never a provider key
export EVAL_SANDBOX=$PWD/evals/sandbox.py EVAL_PYLIB=/path/to/folder-with-pandas EVAL_WORK=/path/to/empty-folder
export EVAL_OUT=$PWD/ui-artifacts/evals/run.json   # Ignored by Git
npx vitest run --config evals/vitest.config.ts
```

`EVAL_PYLIB` comes from `pip install --target`, using the same Python that runs the sandbox (`/opt/conda/bin/python3`; change it in `run.ts` if yours differs). Optional: `EVAL_ONLY=big,refine` (groups or case IDs), `EVAL_ENGINES=direct,pi`, `EVAL_MODELS=a,b`, `EVAL_REPEAT=2`, `EVAL_PARALLEL=4`.

Replies vary between runs. Repeat a case before you trust a small difference, and compare on a model you did not tune with.

## Tried and dropped

An output schema (`response_format` with `json_schema`) for Direct, December 2026. OCTA enforces it. On five large builds it removed all format errors and passed 33 of 50 instead of 25 of 50. On the everyday edits with `glm-5.3-flash` it passed 46 of 56 instead of 55 of 56: added cells nobody asked for, mixed edit forms and lost instructions. `parseEdits` now reads the clear cases instead.
