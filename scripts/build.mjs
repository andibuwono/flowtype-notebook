import {existsSync} from 'node:fs';
import {dirname,resolve,delimiter} from 'node:path';
import {spawnSync} from 'node:child_process';
const local=process.platform==='win32'?'.venv/Scripts/jupyter.exe':'.venv/bin/jupyter';
const executable=process.env.JUPYTER_EXECUTABLE || (existsSync(local)?local:'jupyter');
const result=spawnSync(executable,['labextension','build','.'],{stdio:'inherit',env:{...process.env,PATH:existsSync(executable)?dirname(resolve(executable))+delimiter+process.env.PATH:process.env.PATH}});
if(result.error){process.stderr.write('JupyterLab is needed to build. Install it in .venv or set JUPYTER_EXECUTABLE.\n');process.exit(1);}
process.exit(result.status ?? 1);
