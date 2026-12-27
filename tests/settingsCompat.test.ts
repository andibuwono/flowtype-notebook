import {afterEach,expect,it,vi} from 'vitest';
import {DEFAULTS,SessionSecrets,Usage,makeInlineProvider,makeProvider,normalizeSettings,serializeSettings} from '../src/config';
import {PiiSession,PRIVACY_DEFAULTS} from '../src/privacy/PII';
import {compilePiiRules} from '../src/privacy/RegexEngine';
import {defaultPiiRules} from '../src/privacy/RegexRules';
import {readFileSync} from 'node:fs';

afterEach(()=>vi.unstubAllGlobals());

it('hides and restores order numbers by default',()=>{
 const rules=defaultPiiRules(),order=rules.find(rule=>rule.name==='ORDER_NUMBERS');
 expect(order).toMatchObject({pattern:'ORD-[0-9]{6}',enabled:true,redact:false});
 const session=new PiiSession({...PRIVACY_DEFAULTS,piiRules:rules},[],[],compilePiiRules(rules));
 const source='Refund ORD-204881';
 const masked=session.mask(source);
 expect(masked).not.toContain('ORD-204881');expect(masked).toContain('FTPII_ORDER_NUMBERS_');
 expect(session.restore(masked)).toBe(source);
});

it('round-trips per-connection ask, inline and output defaults',()=>{
 const profile={...DEFAULTS,id:'one',name:'One',model:'base-model',baseURL:'https://one.example/v1',askModel:'ask-model',inlineModel:'inline-model',includeOutputs:true};
 const settings=normalizeSettings({connections:[profile],activeConnectionId:'one'});
 expect(settings.askModel).toBe('ask-model');expect(settings.inlineModel).toBe('inline-model');expect(settings.includeOutputs).toBe(true);
 const saved=JSON.parse(serializeSettings(settings));
 expect(saved.askModel).toBeUndefined();expect(saved.inlineModel).toBeUndefined();expect(saved.includeOutputs).toBeUndefined();
 expect(saved.connections[0]).toMatchObject({askModel:'ask-model',inlineModel:'inline-model',includeOutputs:true});
 expect(normalizeSettings(saved).connections[0]).toMatchObject({askModel:'ask-model',inlineModel:'inline-model',includeOutputs:true});
 expect(DEFAULTS).toMatchObject({askModel:'',inlineModel:'',includeOutputs:false});
});

it('declares the new settings in the schema for global and profile values',()=>{
 const schema=JSON.parse(readFileSync(new URL('../schema/plugin.json',import.meta.url),'utf8'));
 for(const key of ['askModel','inlineModel','includeOutputs'])expect(schema.properties[key]).toBeDefined();
 for(const key of ['askModel','inlineModel','includeOutputs'])expect(schema.properties.connections.items.properties[key]).toBeDefined();
 expect(schema.properties.connections.items.additionalProperties).toBe(false);
});

it('uses ask and inline model overrides only on their own provider paths',async()=>{
 const profile={...DEFAULTS,id:'one',name:'One',provider:'openai-compatible' as const,model:'base-model',baseURL:'https://example.test/v1',streaming:false,askModel:'ask-model',inlineModel:'inline-model'};
 const settings=normalizeSettings({connections:[profile],activeConnectionId:'one'}),secrets=new SessionSecrets(),usage=new Usage();
 const models:string[]=[];
 vi.stubGlobal('fetch',async (_url:unknown,init:RequestInit)=>{models.push((JSON.parse(String(init.body)) as {model:string}).model);return Response.json({choices:[{message:{content:'ok'},finish_reason:'stop'}]});});
 try{
  for await(const text of makeProvider(settings,secrets,usage).complete({prefix:'example'}))expect(text).toBe('ok');
  for await(const text of makeInlineProvider(settings,secrets,usage).complete({prefix:'example'}))expect(text).toBe('ok');
  const plain=normalizeSettings({connections:[{...profile,askModel:'',inlineModel:''}],activeConnectionId:'one'});
  for await(const text of makeProvider(plain,secrets,usage).complete({prefix:'example'}))expect(text).toBe('ok');
  for await(const text of makeInlineProvider(plain,secrets,usage).complete({prefix:'example'}))expect(text).toBe('ok');
 }finally{vi.unstubAllGlobals();}
 expect(models).toEqual(['ask-model','inline-model','base-model','base-model']);
});

it('adds Order numbers enabled to a legacy saved default rule set',()=>{
 const legacyRules=defaultPiiRules().filter(rule=>rule.name!=='ORDER_NUMBERS');
 const settings=normalizeSettings({piiRules:legacyRules});
 expect(settings.piiRules?.find(rule=>rule.name==='ORDER_NUMBERS')).toMatchObject({enabled:true,pattern:'ORD-[0-9]{6}'});
 const custom=[{name:'CUSTOM_1',pattern:'ID-[0-9]+',flags:'',enabled:true,redact:false}];
 expect(normalizeSettings({piiRules:custom}).piiRules).toEqual(custom);
});
