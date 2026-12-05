"""Run an isolated, synthetic JupyterLab UI test fixture (no real notebooks)."""
import os
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import nbformat

with tempfile.TemporaryDirectory(prefix='flowtype-jlab-ui-') as temporary:
 root=Path(temporary)
 settings=root/'settings'/'flowtype-notebook';settings.mkdir(parents=True)
 (settings/'plugin.jupyterlab-settings').write_text(json.dumps({'askEngine':'direct'}))
 notebooks=root/'notebooks';notebooks.mkdir()
 library=notebooks/'library-fixture';library.mkdir()
 (library/'clean.py').write_text('def clean_data(frame, threshold=0.7):\n    return frame.dropna(thresh=threshold)\n')
 (library/'other.py').write_text('def unrelated():\n    return 7\n')
 (library/'.env').write_text('SYNTHETIC_SECRET=must-not-send\n')
 notebook=nbformat.v4.new_notebook(cells=[
  nbformat.v4.new_code_cell('value = 1'),
  nbformat.v4.new_code_cell('def transform(x):\n    return x + 1'),
  nbformat.v4.new_markdown_cell('# Draft\nNeeds improvement'),
  nbformat.v4.new_code_cell('untouched = True')])
 notebook.metadata['language_info']={'name':'flowtype-test','mimetype':'text/x-python','file_extension':'.py'}
 nbformat.write(notebook,notebooks/'Synthetic.ipynb')
 environment={**os.environ,**{name:str(root/directory) for name,directory in [
  ('JUPYTER_CONFIG_DIR','config'),('JUPYTER_DATA_DIR','data'),
  ('JUPYTERLAB_SETTINGS_DIR','settings'),('JUPYTERLAB_WORKSPACES_DIR','workspaces')]}}
 token=os.environ.get('FLOWTYPE_TEST_TOKEN')
 if not token: raise SystemExit('Set FLOWTYPE_TEST_TOKEN to a fresh random value before starting the fixture.')
 environment['JUPYTER_TOKEN']=token
 subprocess.run([sys.executable,'-m','jupyterlab','--no-browser','--ip=127.0.0.1','--port=18889','--ServerApp.port_retries=0','--ServerApp.allow_root=True','--FileContentsManager.delete_to_trash=False',f'--ServerApp.root_dir={notebooks}','--LabApp.expose_app_in_browser=True'],env=environment,check=True)
