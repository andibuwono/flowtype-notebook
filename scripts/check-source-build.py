"""Integration check: clean checkout build, Node-free sdist rebuild, fresh wheel install."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import venv

root = Path(__file__).resolve().parents[1]
python = sys.executable
env = {**os.environ, 'PATH': str(Path(python).parent) + os.pathsep + os.environ.get('PATH', ''), 'PIP_DISABLE_PIP_VERSION_CHECK': '1'}

def run(command, cwd, environment=env):
    result = subprocess.run(command, cwd=cwd, env=environment, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=300)
    if result.returncode:
        print(result.stdout[-12000:])
        raise SystemExit(f'Failed: {command[0:3]}')

with tempfile.TemporaryDirectory(prefix='flowtype-release-check-') as temporary:
    work = Path(temporary)
    source = work / 'source'
    shutil.copytree(root, source, ignore=shutil.ignore_patterns('node_modules', '.venv', 'dist', 'lib', '.git', 'labextension', 'ui-artifacts', '.mobile-server', 'research', '__pycache__', '.env', '.env.*'))
    assert not (source / 'flowtype_notebook/labextension').exists()
    print('Building from source without existing frontend artifacts…', flush=True)
    run([python, '-m', 'build', '--no-isolation'], source)
    run([python, 'scripts/check-dist.py'], source)
    run([python, '-m', 'twine', 'check', '--strict', *map(str, (source / 'dist').iterdir())], source)
    print('Clean source build and distribution checks passed.', flush=True)

    extracted = work / 'extracted'
    extracted.mkdir()
    with tarfile.open(next((source / 'dist').glob('*.tar.gz'))) as archive:
        archive.extractall(extracted, filter='data')
    project = next(extracted.iterdir())
    blockers = work / 'no-node'
    blockers.mkdir()
    for name in ['node', 'npm', 'jlpm', 'jupyter', 'jupyter-builder']:
        shim = blockers / name
        shim.write_text('#!/bin/sh\necho "Unexpected frontend build during sdist rebuild" >&2\nexit 1\n')
        shim.chmod(0o755)
    node_free = {**env, 'PATH': str(blockers) + os.pathsep + env['PATH']}
    run([python, '-m', 'build', '--wheel', '--no-isolation', '--outdir', str(work / 'rebuilt')], project, node_free)
    print('Published-style sdist rebuilt without Node/npm/Jupyter commands.', flush=True)

    installed = work / 'installed'
    venv.EnvBuilder(with_pip=True).create(installed)
    install_python = installed / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    wheel = next((source / 'dist').glob('*.whl'))
    run([str(install_python), '-m', 'pip', 'install', '--no-deps', str(wheel)], work)
    run([str(install_python), '-c', 'import flowtype_notebook; from pathlib import Path; import sys; assert flowtype_notebook.__version__; assert Path(flowtype_notebook.__file__).is_relative_to(sys.prefix)'], work)
    assert (installed / 'share/jupyter/labextensions/flowtype-notebook/package.json').exists()
    print('Wheel installed into a fresh environment with prebuilt JupyterLab assets.', flush=True)
print('Temporary build files cleaned up.')
