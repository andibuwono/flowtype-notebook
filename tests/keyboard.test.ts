import {expect,it} from 'vitest';
import {acceptsFlowType} from '../src/CompletionKeyboard';
it('only handles unmodified Alt+Enter outside composition',()=>{
  const key={key:'Enter',altKey:true,ctrlKey:false,metaKey:false,shiftKey:false,isComposing:false};
  expect(acceptsFlowType(key)).toBe(true);
  for(const other of [{key:'Tab'},{key:'ArrowRight'},{altKey:false},{ctrlKey:true},{metaKey:true},{shiftKey:true},{isComposing:true}])
    expect(acceptsFlowType({...key,...other})).toBe(false);
});
