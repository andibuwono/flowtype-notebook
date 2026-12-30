# Live quality cases for Ask and Explain

68 synthetic cases for Direct, 60 of them also for Pi. They run the extension's own request building, parsing and Pi code against a real model. Run them before and after changing `src/AskPrompts.ts`. A run costs provider tokens (about 130 requests for one pass) and is not part of CI.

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
