import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {FleetRoles} from '../src/prime/roles.js';

const BOM=String.fromCharCode(0xFEFF),NAME='echo-builder-power';
const REGISTRY=JSON.stringify({roles:{builder:{
 primary_skill:NAME,boot_prompt:'FLEET_ROLES/boot_prompts/builder_boot.md',
}}});
const FIELDS='name: '+NAME+'\ndescription: method for builder\n';
const BODY='Verify builder work.\nThen report.';
const skillText=(open='---',close='---')=>open+'\n'+FIELDS+close+'\n\n'+BODY+'\n';
const windows=(text:string)=>text.replace(/\n/g,'\r\n');

async function fixture(
 files:{registry?:string;skill?:string},run:(create:()=>FleetRoles)=>Promise<void>,
){
 const root=mkdtempSync(join(tmpdir(),'prime-roles-marks-'));
 const put=(path:string,text:string)=>{
  mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),text);
 };
 try{
  put('SYSTEMS/codex_auto/role_power_registry.json',files.registry??REGISTRY);
  put('FLEET_ROLES/builder.md','Role builder');
  put('FLEET_ROLES/boot_prompts/builder_boot.md','Boot builder');
  put('CLAUDE_CODE_MARKETPLACE/plugins/echo-fleet-roles/skills/'+NAME+'/SKILL.md',
   files.skill??skillText());
  await run(()=>new FleetRoles({runtimeDir:root}));
 }finally{rmSync(root,{recursive:true,force:true});}
}
async function accepted(files:{registry?:string;skill?:string},body=BODY){
 await fixture(files,async create=>{
  expect(await create().load('builder')).toMatchObject({
   name:'builder',skill:{name:NAME,description:'method for builder',body},
  });
  const selected=await create().select('Build','s1');
  expect(selected.state).toMatchObject({role:'builder',available:true});
  expect(selected.context).toContain('Verify builder work.');
 });
}
async function refused(files:{registry?:string;skill?:string}){
 await fixture(files,async create=>{
  await expect(create().load('builder')).rejects.toThrow();
  const selected=await create().select('Build','s1');
  expect(selected).toMatchObject({context:'',state:{role:'builder',available:false}});
 });
}

describe('fleet role files with a byte order mark or spaces after the dashes',()=>{
 it('loads a registry that starts with a byte order mark',()=>accepted({registry:BOM+REGISTRY}));
 it.each([
  ['a byte order mark',BOM+skillText()],
  ['spaces after the opening dashes',skillText('---  ')],
  ['a tab after the closing dashes',skillText('---','---\t')],
  ['spaces and tabs after both',skillText('--- \t','---\t ')],
  ['a byte order mark and spaces after both',BOM+skillText('--- ','--- ')],
 ])('loads a skill with %s',async(_label,skill)=>{
  await accepted({skill});await accepted({skill:windows(skill)},windows(BODY));
 });
 it.each([
  ['no frontmatter',BODY],
  ['text after the opening dashes',skillText('---text')],
  ['text after the opening dashes and a space',skillText('--- text')],
  ['no closing dashes line','---\n'+FIELDS+'\n'+BODY],
  ['the name of another skill',skillText().replace(NAME,'echo-observer-power')],
 ])('still refuses a skill with %s',async(_label,skill)=>{
  await refused({skill});await refused({skill:BOM+skill});
 });
 it('still refuses a registry that is not valid JSON',async()=>{
  await refused({registry:'{"roles":'});await refused({registry:BOM+'{"roles":'});
 });
});
