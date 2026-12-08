import {existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {spawnSync} from 'node:child_process';

const binary = process.platform === 'win32' ? 'jupyter-builder.exe' : 'jupyter-builder';
const local = join('.venv', process.platform === 'win32' ? 'Scripts' : 'bin', binary);
const executable = process.env.JUPYTER_BUILDER_EXECUTABLE ||
  (process.env.JUPYTER_EXECUTABLE ? join(dirname(process.env.JUPYTER_EXECUTABLE), binary) :
    existsSync(local) ? local : binary);
const result = spawnSync(executable, ['build', '.', '--core-package-file=node_modules/@jupyterlab/core-meta/core.package.json'], {stdio: 'inherit'});
if (result.error) {
  console.error('Could not start jupyter-builder. Install the Python release requirements or set JUPYTER_BUILDER_EXECUTABLE.');
}
process.exit(result.status ?? 1);
