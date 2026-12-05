# Publishing FlowType Notebook

**Current handoff:** local packaging and workflows are prepared. GitHub owner/repository selection and PyPI/TestPyPI publisher registration are pending. Nothing has been pushed or published.

The GitHub repository root must be **this directory**, not the parent containing both plugins. Package name: `flowtype-notebook`; initial version: `0.1.0`. Publishing to PyPI does not require publishing the npm package.

## 1. Create the GitHub repository

Create your repository, then run these commands from this directory, substituting your actual owner/repository:

```sh
git remote add origin https://github.com/OWNER/REPOSITORY.git
git push -u origin main
```

No remote is assumed or created by the preparation scripts. Frontend build output, local environments, keys, and distribution files are gitignored. CI scans the checkout and release archives for credentials, builds from the committed source and lockfile, injects actual GitHub repository links, and retains a validated wheel and sdist as artifacts. The README uses a checked-in screenshot from a synthetic notebook. During the CI build, its image and documentation links are rewritten to the release commit for display on PyPI. Run the repository metadata script in a disposable checkout when previewing that transformation locally. Research files are not included in Python distributions.

## 2. Configure Trusted Publishing

Create a PyPI account and enable its required account security. For an unpublished project, use [PyPI's pending publisher form](https://pypi.org/manage/account/publishing/). If the project already belongs to you, add the publisher from its Publishing settings. A missing project page does not reserve the name.

Use these exact values, with your real GitHub owner and repository:

| Field | PyPI | Optional TestPyPI |
| --- | --- | --- |
| Project | `flowtype-notebook` | `flowtype-notebook` |
| Owner | Your GitHub owner | Same owner |
| Repository | Repository name only | Same repository |
| Workflow filename | `release.yml` | `testpypi.yml` |
| Environment | `pypi` | `testpypi` |

Create matching GitHub environments under **Settings → Environments**. Protect `pypi` with a release approval and suitable tag restrictions. Configure TestPyPI separately at [its pending publisher form](https://test.pypi.org/manage/account/publishing/) if you want a dry run. The workflows use short-lived OIDC credentials; do not add a PyPI API token or store an LLM API key in repository secrets. See [PyPI's Trusted Publishing instructions](https://docs.pypi.org/trusted-publishers/using-a-publisher/).

## 3. Validate locally

Use Node 22 and Python 3.11+ for release development. Runtime Python support is declared in `pyproject.toml`.

```sh
python -m pip install -r scripts/requirements-release.txt
npm ci
npm test
npm run build
python scripts/check-release.py
# Remove obsolete files from dist/ if it contains older versions.
python -m build --no-isolation
python scripts/check-dist.py
python -m twine check --strict dist/*
```

A clean checkout can also build through `python -m build`: the Hatch/Jupyter build hook compiles frontend assets when absent. This needs Node/npm. Published sdists include the prebuilt assets, so rebuilding those sdists or installing wheels does not require Node. When changing frontend code with old generated assets present, run `npm run build` explicitly before packaging.

Never upload a wheel without the embedded remote entry, schema, stylesheet, and install metadata. The distribution check enforces these and excludes local environments, research, and secret files. CI also rebuilds the wheel from the sdist and checks installation in JupyterLab.

## 4. Optional TestPyPI dry run

After configuring its environment and publisher, run **Actions → Publish to TestPyPI → Run workflow**. The workflow builds and validates source before uploading. Each TestPyPI version can be uploaded only once.

To try the exact artifact without mixing package indexes:

```sh
python -m pip install 'jupyterlab>=4.4,<5'
python -m pip download --no-deps --index-url https://test.pypi.org/simple/ flowtype-notebook==0.1.0 -d /tmp/flowtype-test-wheel
python -m pip install --no-deps /tmp/flowtype-test-wheel/flowtype_notebook-0.1.0-py3-none-any.whl
```

Restart JupyterLab and refresh its browser page. TestPyPI publication does not publish to production PyPI.

## 5. Publish the release

Wait for the GitHub **Build and validate** workflow to pass. Create a GitHub release tagged **`v0.1.0`** from the reviewed commit; use `CHANGELOG.md` for its description. Publishing the release triggers `release.yml`, rebuilds and validates the distributions, then uploads them after the `pypi` environment permits the job.

The tag must exactly match the declared version. PyPI versions are immutable: a correction requires a new version and release. For later releases, update `pyproject.toml`, `package.json`, both version fields in `package-lock.json`, and `flowtype_notebook/__init__.py`, then update the changelog. `check-release.py` rejects mismatches.

After publication, verify:

```sh
python -m pip install --upgrade flowtype-notebook
jupyter labextension list
```

Open JupyterLab, configure a provider, and smoke-test inline completion and Ask with a disposable notebook. Local checks and CI preparation are not evidence that a live PyPI upload has occurred; inspect the publishing job and project page.
