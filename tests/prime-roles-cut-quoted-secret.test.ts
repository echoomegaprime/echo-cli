import {describe,it,expect} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {FleetRoles} from '../src/prime/roles.js';

type Texts={role:string;boot:string;L1:string;L2:string};
const LIMITS:Array<[keyof Texts,number]>=[['role',2000],['boot',6000],['L1',1500],['L2',10000]];
const NAME='echo-builder-power',WORDS='ALPHAWORD BRAVOWORD '.repeat(10).trim();
const FIELDS='name: '+NAME+'\ndescription: method for builder\n';
const PLAIN='Plain words.\n'.repeat(1000);
/** The apostrophes in the last text must not close a single quote that a cut left open before it. */
const DEFAULTS:Texts={
 role:'Role builder',boot:'Boot builder',L1:FIELDS.trim(),L2:"Don't skip the builder's checks.",
};
/** Ordinary text of exactly this length, which is also valid at the start of the frontmatter. */
const lead=(length:number)=>(FIELDS+PLAIN).slice(0,length-1)+'\n';

async function select(changed:Partial<Texts>){
 const texts={...DEFAULTS,...changed},root=mkdtempSync(join(tmpdir(),'prime-roles-quoted-'));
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

describe.each(LIMITS)('quoted value in fleet role text %s with the limit %i',(field,limit)=>{
 const names=['password: ','passphrase: ','"password": '];
 const cases=names.flatMap(name=>['"',"'"].map(quote=>[name,quote]));
 it.each(cases)('hides the value of %s in %s across the limit',async(name,quote)=>{
  const before=lead(limit-40)+name;
  const {context,shown}=await select({[field]:before+quote+WORDS+quote+'\nAfter'});
  expect(context).not.toMatch(/ALPHA|BRAVO/);
  expect(shown).toEqual({...DEFAULTS,[field]:before+'[REDACTED]'});
 });
 it.each([
  `"it\\"s ${WORDS}"`,`'it\\'s ${WORDS}'`,`'it''s ${WORDS}'`,
 ])('does not end the value at a quote inside it: %s',async value=>{
  const before=lead(limit-40)+'password: ';
  const {context,shown}=await select({[field]:before+value});
  expect(context).not.toMatch(/ALPHA|BRAVO/);
  expect(shown).toEqual({...DEFAULTS,[field]:before+'[REDACTED]'});
 });
 it.each([
  `"""it "is" ${WORDS}"""`,`'''it's ${WORDS}'''`,`" ${WORDS}"`,`"(${WORDS})"`,
 ])('hides a value in triple quotes or with a mark or space first: %s',async value=>{
  for(const line of ['','Print "Password: " first.\n']){
   const before=lead(limit-70)+line+'password: ';
   const {context,shown}=await select({[field]:before+value});
   expect(context).not.toMatch(/ALPHA|BRAVO/);
   expect(shown).toEqual({...DEFAULTS,[field]:before+'[REDACTED]'});
  }
 });
 it.each([
  'cd "${ROOT}"/src',"cd '${ROOT}'/src",'**"Never guess."**',"**'Never guess.'**",
  `Use '"' here.`,`Use "'" here.`,'Use the "-sign',"Use the '-sign",'Print "Password: " first.',
 ])('hides a value with a mark first after other quotes: %s',async line=>{
  for(const quote of ['"',"'"])for(const mark of ['!','*','$',' '])for(const gap of ['\n',' ']){
   const before=lead(limit-70)+line+gap+'password: ';
   const {context,shown}=await select({[field]:before+quote+mark+WORDS+quote});
   expect(context).not.toMatch(/ALPHA|BRAVO/);
   expect(shown).toEqual({...DEFAULTS,[field]:before+'[REDACTED]'});
  }
 });
 it.each([
  'Run echo "password="$PW first.','Use "user="+name+" password="+word first.',
  'Call input(f"Password: ") first.',
  "Run grep 'password=' config.txt first.",'Print "Password: " first.',
  "Print 'Your passphrase: ' first.","Run grep 'password=\"' config.txt first.",
  'Find `password="` in the file first.',
 ])('keeps the text after a quoted label up to the limit: %s',async label=>{
  for(const tail of ['Don\'t say "no" here.',"Check the builders' work."]){
   const text=lead(100)+label+'\n'+PLAIN.slice(0,limit)+tail;
   const {shown}=await select({[field]:text});
   expect(shown).toEqual({...DEFAULTS,[field]:text.slice(0,limit)});
  }
 });
 it.each(['"',"'"])('hides a value when only its opening %s is within the limit',async quote=>{
  const before=lead(limit-11)+'password: ';
  const {context,shown}=await select({[field]:before+quote+WORDS+quote});
  expect(context).not.toMatch(/ALPHA|BRAVO/);
  expect(shown).toEqual({...DEFAULTS,[field]:before+'[REDACTED]'});
 });
 it.each(['"',"'"])('keeps the %s around a value within the limit',async quote=>{
  const value='password: '+quote+WORDS+quote,hidden='password: '+quote+'[REDACTED]'+quote;
  const inside=await select({[field]:lead(100)+value+'\nAfter'});
  expect(inside.shown).toEqual({...DEFAULTS,[field]:lead(100)+hidden+'\nAfter'});
  const before=lead(limit-value.length),atLimit=await select({[field]:before+value+'\nAfter'});
  expect(atLimit.shown).toEqual({...DEFAULTS,[field]:before+hidden});
 });
 it('cuts quoted text without a credential name at the limit',async()=>{
  const text=lead(limit-40)+'The owner said: "'+WORDS+'"';
  const {shown}=await select({[field]:text});
  expect(shown).toEqual({...DEFAULTS,[field]:text.slice(0,limit)});
 });
});
