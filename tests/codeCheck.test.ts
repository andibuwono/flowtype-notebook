import {it,expect} from 'vitest';
import {checkPython} from '../src/CodeCheck';
import {askOutputs} from '../src/AskOutputs';
import {askPrompt,captureTargets} from '../src/notebookEdits';
const run=(source:string,prior='')=>checkPython([{index:0,source:prior,target:false},{index:1,source,target:true}]);
it('finds undefined dataframe aliases and functions while respecting notebook imports and parameters',()=>{
 const result=run('a, b = train_test_split(features, test_size=TEST_SIZE, random_state=SEED)\nmodel = RandomForestClassifier(n_estimators=TREE_COUNT)\nmodel.fit(a, labels)','from sklearn.model_selection import train_test_split\nSEED = 42\nTEST_SIZE = 0.2\nfeatures = []\nlabels = []');
 expect(result.warnings.join('\n')).toContain('RandomForestClassifier has no definition');expect(result.warnings.join('\n')).toContain('TREE_COUNT has no definition');expect(result.warnings.join('\n')).not.toMatch(/features has|labels has|test_size has|train_test_split has|model has|fit has/);
});
it('keeps function locals separate and resolves parameters, defaults, annotations and closures',()=>{
 expect(run('def outer(x: int = DEFAULT):\n    local = x\n    def inner(y):\n        return local + y\n    return inner(x)\nresult = outer()','DEFAULT = 3').warnings).toEqual([]);
 expect(run('def f(x):\n    local = x\n    return local\nprint(local)').warnings.join()).toContain('local has no definition');
 expect(run('def f(x=unknown):\n    return x').warnings.join()).toContain('unknown has no definition');
});
it('handles aliases, destructuring, loops, lambdas, comprehensions, keywords, and attribute reads',()=>{
 const code='import numpy as np\nfrom pathlib import Path as P\na, b = [1, 2]\nf = lambda x: x + a\nvalues = [f(x) for x in data if x > cutoff]\nfor k, v in pairs:\n    print(k, v)\nobj.value = np.mean(values)\nwith open(path) as handle:\n    text = handle.read()';
 expect(run(code,'data=[]\ncutoff=0\npairs=[]\nobj=None\npath="x"').warnings).toEqual([]);
 expect(run('items = [x for x in data]\nprint(x)','data=[]').warnings.join()).toContain('x has no definition');
});
it('uses earlier proposed cell edits but never treats later notebook cells as existing dependencies',()=>{
 const report=checkPython([{index:0,source:'SEED=42',target:true},{index:1,source:'print(SEED, future)',target:true},{index:2,source:'future=1',target:false}]);
 expect(report.warnings.join()).toContain('future has no definition');expect(report.warnings.join()).not.toContain('SEED has');
});
it('scopes generator arguments and tuple generators without hiding missing dependencies',()=>{
 expect(run('def weighted_mean(values, weights):\n    return sum(v * w for v, w in zip(values, weights)) / sum(weights)').warnings).toEqual([]);
 expect(run('pairs = ((x, y) for x, y in data)\nprint(x)','data=[]').warnings.join()).toContain('x has no definition');
 const warnings=run('result = sum(x * missing for x in data)','data=[]').warnings.join();
 expect(warnings).toContain('missing has no definition');expect(warnings).not.toContain('x has no definition');
});
it('flags syntax recovery and explicitly marks notebook magics and bounded coverage',()=>{
 expect(run('answer = (').warnings.join()).toContain('syntax error');
 expect(run('%matplotlib inline\nprint(missing)').warnings.join()).toContain('magic/shell');
 expect(run('%%bash\necho hi').warnings.join()).toContain('checking skipped');
 expect(run('x'.repeat(128001)).warnings.join()).toContain('too large');
});
it('does not interpret comments, strings, property names, or keyword arguments as missing references',()=>{
 expect(run('# missing_variable\nmessage = "missing_name"\nprint(message, end="")\nframe.dropna(axis=0)','frame = None').warnings).toEqual([]);
});
it('extracts bounded plain-text selected outputs and errors, excluding HTML and images',()=>{
 const rows=askOutputs([{index:2,outputs:[{output_type:'stream',text:['hello\n']},{output_type:'display_data',data:{'text/html':'<script>secret</script>','image/png':'secret'}},{output_type:'error',ename:'NameError',evalue:"name df is not defined",traceback:['\u001b[31mline 3\u001b[0m','NameError: df']}]}]);
 expect(rows[0].cell).toBe(3);expect(rows[0].text).toContain('NameError');expect(rows[0].text).not.toContain('secret');expect(rows[0].text).not.toContain('\u001b');
 const large=askOutputs([{index:0,outputs:[{output_type:'stream',text:'日本語"\\'.repeat(4000)}]}],400);expect(JSON.stringify(large).length).toBeLessThanOrEqual(400);
});
it('includes output evidence only when explicitly passed and never makes it an edit target',()=>{
 const targets=captureTargets([{id:'cell',type:'code',source:'print(df)'}],[0]);
 expect(JSON.parse(askPrompt('Fix',targets))).not.toHaveProperty('readOnlySelectedOutputs');
 const value=JSON.parse(askPrompt('Fix error',targets,undefined,[],[{cell:1,text:'NameError: df'}]));
 expect(value.readOnlySelectedOutputs[0].text).toBe('NameError: df');expect(value.targets).toHaveLength(1);
});
