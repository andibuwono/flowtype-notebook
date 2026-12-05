import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const local=process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python';
const executable=process.env.PYTHON || (existsSync(local)?local:'python');
const result=spawnSync(executable,['-m','build','--no-isolation'],{stdio:'inherit'});
if(result.error){process.stderr.write('Python build and hatchling are required in the selected environment.\n');process.exit(1);}
process.exit(result.status ?? 1);
