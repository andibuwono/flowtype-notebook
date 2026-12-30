"""Validate distributable contents without trusting the local source tree."""
from email.parser import BytesParser
import json
import os
from pathlib import Path
import re
import tarfile
import zipfile

root = Path(__file__).resolve().parents[1]
dist = root / 'dist'
wheels = list(dist.glob('*.whl'))
sdists = list(dist.glob('*.tar.gz'))
assert len(wheels) == len(sdists) == 1, 'Clean dist/ before building one version.'
prefix = 'flowtype_notebook-'
def check_paths(names):
    for name in names:
        assert not any(part in {'node_modules', '.venv', '.git', 'research', 'ui-artifacts', '.mobile-server', '__pycache__'} for part in name.split('/')), name
        assert not re.search(r'(^|/)\.env(?:\.|$)', name), name

with zipfile.ZipFile(wheels[0]) as wheel:
    names = wheel.namelist()
    check_paths(names)
    metadata_path = next(name for name in names if name.endswith('.dist-info/METADATA'))
    metadata = BytesParser().parsebytes(wheel.read(metadata_path))
    version = metadata['Version']
    assert metadata['Name'] == 'flowtype-notebook'
    assert metadata['License-Expression'] == 'MIT'
    assert metadata['Description-Content-Type'].startswith('text/markdown')
    description = metadata.get_payload()
    readme = (root / 'README.md').read_text()
    repository = os.environ.get('GITHUB_REPOSITORY')
    revision = os.environ.get('GITHUB_SHA', 'HEAD')
    # In CI, configure-repository.py has already pinned the README links to the revision.
    hosted = re.escape(f'https://raw.githubusercontent.com/{repository}/{revision}/')
    images = re.findall(rf'!\[[^\]]*\]\((?:{hosted})?(docs/images/[^) \t]+\.png)\)', readme)
    assert 'docs/images/notebook-review.png' in images, 'Missing hero screenshot in README'
    for image_path in images:
        image_target = f'https://raw.githubusercontent.com/{repository}/{revision}/{image_path}' if repository else image_path
        if repository:
            assert f']({image_target})' in description, f'PyPI screenshot must link to the release revision: {image_path}'
        else:
            assert image_path in description, f'Missing screenshot in package description: {image_path}'
    asset_root = f'{prefix}{version}.data/data/share/jupyter/labextensions/flowtype-notebook/'
    package = json.loads(wheel.read(asset_root + 'package.json'))
    assert package['version'] == version
    assert asset_root + package['jupyterlab']['_build']['load'] in names
    for required in ['static/style.js', 'static/third-party-licenses.json', 'schemas/flowtype-notebook/plugin.json', 'install.json']:
        assert asset_root + required in names, required
    assert any(name.endswith('/licenses/LICENSE') for name in names)
    assert any(name.endswith('/licenses/THIRD_PARTY_NOTICES.md') for name in names)
    assert not any(name.startswith('flowtype_notebook/labextension/') for name in names), 'Duplicated frontend assets in wheel'
with tarfile.open(sdists[0]) as archive:
    names = archive.getnames()
    top = names[0].split('/')[0]
    for path in ['docs/images/notebook-review.png', 'pyproject.toml', 'package.json', 'package-lock.json', 'src/index.ts', 'flowtype_notebook/labextension/static/style.js', 'webpack.config.cjs', 'scripts/build.mjs', 'scripts/check-source-build.py', 'scripts/check-release.py', 'scripts/requirements-release.txt', 'LICENSE', 'THIRD_PARTY_NOTICES.md', *images]:
        assert f'{top}/{path}' in names, path
check_paths(names)
print(f'Validated wheel and sdist for {version}; frontend assets, schema and license included.')
