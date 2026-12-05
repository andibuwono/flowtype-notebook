import {parser} from '@lezer/python';
import type {SyntaxNode} from '@lezer/common';
export interface CheckCell {index:number;source:string;target:boolean}
export interface CodeReport {summary:string;warnings:string[]}
interface Scope {names:Set<string>;parent?:Scope}
const builtins=new Set(('abs all any ascii bin bool breakpoint bytearray bytes callable chr classmethod compile complex delattr dict dir divmod enumerate eval exec filter float format frozenset getattr globals hasattr hash help hex id input int isinstance issubclass iter len list locals map max memoryview min next object oct open ord pow print property range repr reversed round set setattr slice sorted staticmethod str sum super tuple type vars zip __import__ __name__ __file__ __doc__ __package__ __builtins__ display get_ipython In Out _ _i _ii _iii _ih _oh Exception BaseException ArithmeticError AssertionError AttributeError EOFError ImportError IndexError KeyError LookupError NameError NotImplementedError OSError OverflowError RuntimeError StopIteration SyntaxError TypeError UnboundLocalError ValueError ZeroDivisionError FileNotFoundError ModuleNotFoundError Warning UserWarning DeprecationWarning NotImplemented Ellipsis').split(' '));
const children=(node:SyntaxNode)=>{const rows:SyntaxNode[]=[];for(let child=node.firstChild;child;child=child.nextSibling)rows.push(child);return rows;};
function analyze(source:string,known:Set<string>){
 const root:Scope={names:new Set(known)},refs:{name:string;scope:Scope;from:number}[]=[];let errors=0;
 // Line magics and shell escapes are opaque; preserve source offsets for diagnostics.
 const masked=source.replace(/^[ \t]*[!%].*$/gm,line=>' '.repeat(line.length));
 const text=(node:SyntaxNode)=>source.slice(node.from,node.to);
 const bind=(node:SyntaxNode,scope:Scope)=>{if(node.name==='VariableName')scope.names.add(text(node));else if(['TupleExpression','ArrayExpression','TuplePattern','SequencePattern','CapturePattern','StarPattern'].includes(node.name))for(const child of children(node))bind(child,scope);else visit(node,scope);};
 const visit=(node:SyntaxNode,scope:Scope):void=>{
  if(node.type.isError){errors++;return;}
  const rows=children(node);
  if(node.name==='ImportStatement'){
   const statement=text(node).replace(/[()\n]/g,' '),from=/^from\s+\S+\s+import\s+(.+)$/.exec(statement),imports=from?.[1] ?? statement.replace(/^import\s+/,'');
   for(const entry of imports.split(',')){const [path,alias]=entry.trim().split(/\s+as\s+/);if(path && path!=='*')scope.names.add(alias || (from?path:path.split('.')[0]));}return;
  }
  if(['FunctionDefinition','ClassDefinition','LambdaExpression'].includes(node.name)){
   const local:Scope={names:new Set(),parent:scope},name=rows.find(child=>child.name==='VariableName');
   if(node.name!=='LambdaExpression' && name)scope.names.add(text(name));
   for(const child of rows){if(child===name && node.name!=='LambdaExpression')continue;
    if(child.name==='ParamList'){
     let parameter=true;
     for(const part of children(child)){if(part.name===','){parameter=true;continue;}if(part.name==='AssignOp'){parameter=false;continue;}if(part.name==='VariableName'&&parameter){local.names.add(text(part));parameter=false;}else if(part.name==='TypeDef'||part.name==='VariableName'||children(part).length)visit(part,scope);}
    }else visit(child,child.name==='Body'||node.name==='LambdaExpression'?local:scope);
   }return;
  }
  // Lezer represents unparenthesized generator arguments as an ArgList with
  // a direct `for` child, rather than a named comprehension node.
  if(node.name.includes('Comprehension') || (['ArgList','TupleExpression'].includes(node.name) && rows.some(child=>child.name==='for'))){
   const local:Scope={names:new Set(),parent:scope},bound=new Set<number>();let target=false;
   for(const child of rows){if(child.name==='for'){target=true;continue;}if(child.name==='in'){target=false;continue;}if(target){bind(child,local);bound.add(child.from);}}
   for(const child of rows)if(!bound.has(child.from))visit(child,local);return;
  }
  if(node.name==='AssignStatement'){
   const last=rows.map(n=>n.name).lastIndexOf('AssignOp');
   if(last>=0){for(let i=0;i<rows.length;i++)if(i<last && rows[i].name!=='AssignOp')bind(rows[i],scope);else if(i>last)visit(rows[i],scope);return;}
   const first=rows.find(n=>n.name==='VariableName');if(first)bind(first,scope);for(const row of rows)if(row!==first)visit(row,scope);return;
  }
  if(node.name==='ForStatement'){
   let target=false;for(const child of rows){if(child.name==='for'){target=true;continue;}if(child.name==='in'){target=false;continue;}if(target)bind(child,scope);else visit(child,scope);}return;
  }
  if(node.name==='WithStatement'||node.name==='TryStatement'){
   let alias=false;for(const child of rows){if(child.name==='as'){alias=true;continue;}if(alias&&child.name==='VariableName'){bind(child,scope);alias=false;}else visit(child,scope);}return;
  }
  if(node.name==='VariableName'){
   if(node.parent?.name==='ArgList' && node.nextSibling?.name==='AssignOp')return;
   refs.push({name:text(node),scope,from:node.from});return;
  }
  for(const child of rows)visit(child,scope);
 };
 visit(parser.parse(masked).topNode,root);
 const missing=refs.filter(ref=>{if(builtins.has(ref.name)||/^_\d+$/.test(ref.name))return false;for(let scope:Scope|undefined=ref.scope;scope;scope=scope.parent)if(scope.names.has(ref.name))return false;return true;});
 return {names:root.names,missing,errors,opaque:/^[ \t]*[!%]/m.test(source)};
}
/** Source-order check only; never reads the kernel or runs generated code. */
export function checkPython(cells:readonly CheckCell[]):CodeReport {
 let known=new Set<string>(),budget=1000000;const warnings:string[]=[];let checked=0,partial=false;
 for(const cell of [...cells].sort((a,b)=>a.index-b.index)){
  if(cell.source.length>128000 || cell.source.length>budget){partial=true;if(cell.target)warnings.push(`Cell ${cell.index+1}: too large for static checking.`);continue;}budget-=cell.source.length;
  if(/^\s*%%/m.test(cell.source)){if(cell.target)warnings.push(`Cell ${cell.index+1}: cell magic; Python checking skipped.`);continue;}
  const result=analyze(cell.source,known);known=result.names;
  if(!cell.target)continue;checked++;
  if(result.errors)warnings.push(`Cell ${cell.index+1}: possible Python syntax error (${result.errors} parser recovery points).`);
  if(result.opaque)warnings.push(`Cell ${cell.index+1}: magic/shell lines were not checked.`);
  const names=[...new Set(result.missing.map(ref=>ref.name))];
  for(const name of names.slice(0,12)){const ref=result.missing.find(ref=>ref.name===name)!;const line=cell.source.slice(0,ref.from).split('\n').length;warnings.push(`Cell ${cell.index+1}, line ${line}: ${name} has no definition in preceding notebook source or this scope.`);}
  if(names.length>12)warnings.push(`Cell ${cell.index+1}: ${names.length-12} more possible missing references.`);
 }
 if(partial)warnings.push('Notebook source exceeded the check budget; reference coverage is incomplete.');
 return {summary:`Static Python check · ${checked} cells · not executed`,warnings};
}
