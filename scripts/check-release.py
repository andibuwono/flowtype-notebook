"""Fail early on version/tag mismatches and accidental runtime expansion."""
import ast
import json
import os
from pathlib import Path
import tomllib

root = Path(__file__).resolve().parents[1]
project = tomllib.loads((root / 'pyproject.toml').read_text())['project']
package = json.loads((root / 'package.json').read_text())
lock = json.loads((root / 'package-lock.json').read_text())
module = ast.parse((root / 'flowtype_notebook/__init__.py').read_text())
python_version = next(ast.literal_eval(node.value) for node in module.body if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == '__version__' for t in node.targets))
versions = [project['version'], package['version'], lock['version'], lock['packages']['']['version'], python_version]
if len(set(versions)) != 1:
    raise SystemExit(f'Version mismatch: {versions}')
tag = os.environ.get('EXPECTED_TAG', '')
if tag and tag != 'v' + project['version']:
    raise SystemExit(f'Release tag must be v{project["version"]}, received {tag!r}')
repository = os.environ.get('GITHUB_REPOSITORY', '')
if repository:
    expected_url = 'https://github.com/' + repository
    assert project.get('urls', {}).get('Source') == expected_url, 'Configure repository metadata before release checks.'
    assert package.get('repository', {}).get('url') == expected_url + '.git'
assert project['name'] == 'flowtype-notebook'
assert package['name'] == 'flowtype-notebook'
assert project['license'] == 'MIT'
assert (root / 'LICENSE').is_file()
install = json.loads((root / 'install.json').read_text())
assert install['packageName'] == project['name']
assert not list((root / 'flowtype_notebook').glob('*serverextension*'))
print(f'Release metadata consistent: {project["name"]} {project["version"]}')
