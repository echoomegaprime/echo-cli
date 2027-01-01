import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {FleetRoles} from '../src/prime/roles.js';

type Texts={role:string;boot:string;L1:string;L2:string};
const LIMITS:Array<[keyof Texts,number]>=[['role',2000],['boot',6000],['L1',1500],['L2',10000]];
const NAME='echo-builder-power',MARKER='[REDACTED PRIVATE KEY]',KEY_WORD='FAKEKEYBODY';
const FIELDS='name: '+NAME+'\ndescription: method for builder\n';
const PLAIN='Plain words.\n'.repeat(1000);
const DEFAULTS:Texts={
 role:'Role builder',boot:'Boot builder',L1:FIELDS.trim(),L2:'Verify builder work.',
};
const [begin,end]=['BEGIN','END'].map(word=>`-----${word} PRIVATE KEY-----`);
const KEY=begin+'\n'+(KEY_WORD+'\n').repeat(40)+end;
const CERTIFICATE=[begin,'Plain words.',end].join('\n').replaceAll('PRIVATE KEY','CERTIFICATE');
/** Ordinary text of exactly this length, which is also valid at the start of the frontmatter. */
const lead=(length:number)=>(FIELDS+PLAIN).slice(0,length-1)+'\n';

async function select(changed:Partial<Texts>){
 const texts={...DEFAULTS,...changed},root=mkdtempSync(join(tmpdir(),'prime-roles-cut-'));
 const put=(path:string,text:string)=>{
  mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),text);
 };
 try{
  put('SYSTEMS/codex_auto/role_power_registry.json',JSON.stringify({roles:{builder:{
   primary_skill:NAME,boot_prompt:'FLEET_ROLES/boot_prompts/builder_boot.md',
  }}}));
  put('FLEET_ROLES/builder.md',texts.role);
  put('FLEET_ROLES/boot_prompts/builder_boot.md',texts.boot);
  put('CLAUDE_CODE_MARKETPLACE/plugins/echo-fleet-roles/skills/'+NAME+'/SKILL.md',
   '---\n'+texts.L1+'\n---\n\n'+texts.L2+'\n');
  const {state,context}=await new FleetRoles({runtimeDir:root}).select('Build','s1');
  expect(state).toMatchObject({role:'builder',available:true});
  return {context,shown:JSON.parse(context.slice(context.indexOf('\n')+1)) as Texts};
 }finally{rmSync(root,{recursive:true,force:true});}
}

describe.each(LIMITS)('fleet role text %s with the limit %i',(field,limit)=>{
 it('hides a private key that crosses the limit and keeps the text before it',async()=>{
  const before=lead(limit-100);
  const {context,shown}=await select({[field]:before+KEY+'\nAfter'});
  expect(context).not.toContain(KEY_WORD);
  expect(shown).toEqual({...DEFAULTS,[field]:before+MARKER+'\nAfter'});
 });
 it('cuts the marker at the limit when it does not fit',async()=>{
  const before=lead(limit-10);
  const {context,shown}=await select({[field]:before+KEY});
  expect(context).not.toContain(KEY_WORD);
  expect(shown).toEqual({...DEFAULTS,[field]:before+MARKER.slice(0,10)});
 });
 it('hides a second key that crosses the limit after a complete one',async()=>{
  const before=lead(limit-KEY.length-100);
  const {context,shown}=await select({[field]:before+KEY+'\nBetween\n'+KEY});
  expect(context).not.toContain(KEY_WORD);
  expect(shown).toEqual({...DEFAULTS,[field]:before+MARKER+'\nBetween\n'+MARKER});
 });
 it('still hides a named value between two keys',async()=>{
  const before=lead(limit-KEY.length-200),value='FAKEVALUE';
  const between='\nsecret:\n  password: '+value+' here\n';
  const {context,shown}=await select({[field]:before+KEY+between+KEY});
  expect(context).not.toContain(KEY_WORD);expect(context).not.toContain(value);
  const hidden='\nsecret:[REDACTED]  password: [REDACTED] here\n';
  expect(shown).toEqual({...DEFAULTS,[field]:before+MARKER+hidden+MARKER});
 });
 it('still hides a private key within the limit',async()=>{
  const before=lead(100);
  const {context,shown}=await select({[field]:before+KEY+'\nAfter'});
  expect(context).not.toContain(KEY_WORD);
  expect(shown).toEqual({...DEFAULTS,[field]:before+MARKER+'\nAfter'});
 });
 it('cuts text without credentials at the same place as before',async()=>{
  const rule='\nAuthorization:\n  Only the owner approves.\n';
  const text=FIELDS+CERTIFICATE+rule+CERTIFICATE+'\n'+PLAIN;
  const {shown}=await select({[field]:text});
  // The redactor takes the escaped line break after this name as its value, and nothing more.
  const expected=text.slice(0,limit).replace('Authorization:\n','Authorization:[REDACTED]');
  expect(shown).toEqual({...DEFAULTS,[field]:expected});
 });
});
