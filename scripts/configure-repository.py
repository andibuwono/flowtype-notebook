"""Set real repository links locally or from GitHub's GITHUB_REPOSITORY in CI."""
import json
import os
from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parents[1]
repository = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('GITHUB_REPOSITORY', '')
if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repository):
    raise SystemExit('Supply the real GitHub owner/repository.')
url = f'https://github.com/{repository}'
# PyPI renders the embedded description outside the checkout. Pin images and
# document links to the revision that produced this distribution.
revision = os.environ.get('GITHUB_SHA') or 'HEAD'
if revision != 'HEAD' and not re.fullmatch(r'[0-9a-fA-F]{40}', revision):
    raise SystemExit('Expected GITHUB_SHA to be a full commit SHA.')
readme = root / 'README.md'
def hosted_link(match):
    marker, label, path = match.groups()
    if not (root / path).is_file():
        raise SystemExit(f'Missing README asset or document: {path}')
    base = f'https://raw.githubusercontent.com/{repository}/{revision}' if marker else f'{url}/blob/{revision}'
    return f'{marker}[{label}]({base}/{path})'
readme.write_text(re.sub(r'(!?)\[([^\]\n]*)\]\(([\w./-]+)\)', hosted_link, readme.read_text()))
project = root / 'pyproject.toml'
text = project.read_text()
text = re.sub(r'(?ms)^\[project\.urls\]\n.*?(?=^\[|\Z)', '', text)
text += f'\n[project.urls]\nSource = "{url}"\nIssues = "{url}/issues"\nDocumentation = "{url}/blob/HEAD/README.md"\nReleases = "{url}/releases"\n'
project.write_text(text)
package = root / 'package.json'
data = json.loads(package.read_text())
data.update(repository={'type': 'git', 'url': url + '.git'}, homepage=url + '#readme', bugs={'url': url + '/issues'})
package.write_text(json.dumps(data, indent=2) + '\n')
print(f'Configured repository links for {repository}')
