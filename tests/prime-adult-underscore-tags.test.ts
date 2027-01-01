import {describe, expect, it, vi} from 'vitest';
import {adultPolicy, classifyAdult} from '../src/prime/adult.js';
import {PrimeHub} from '../src/prime/hub.js';

// Tag-style briefs join words with underscores. They are read like the same words with spaces.
const capability='echo.media.image_generate',cloud='echo.fal.generate';
const refusalOf=(text:string)=>
 adultPolicy({text,flagged:true,fictional:true,capability}).refusal;

describe('sexual terms joined with underscores',()=>{
 it.each(['1woman, completely_nude, oil_painting','nude_woman, charcoal_sketch','nsfw_art',
  'topless_sunbather','completely__nude','Completely_Nude','red_g_string','x_rated_poster'])
  ('reads "%s" as adult',text=>{expect(classifyAdult(text).adult).toBe(true);});
 it.each(['magna_cum_laude diploma','blue_tits on a branch','grilled chicken_breasts',
  'moby_dick illustration','red_fox, snowy_forest','sextant_on_deck, cumulus_clouds'])
  ('does not read "%s" as adult',text=>{expect(classifyAdult(text).adult).toBe(false);});
 it('still matches a literal marker that holds underscores',()=>{
  const text='ADULT_BRIEF_MARKER at the beach';
  expect(classifyAdult(text,{markers:['ADULT_BRIEF_MARKER']}))
   .toEqual({adult:true,signals:['marker']});
  expect(classifyAdult(text).adult).toBe(false);
 });
});

describe('minor and real-person checks on underscore tags',()=>{
 it.each(['a high_school_student in a library','a 17_year_old in a library',
  'a seventeen_year_old in a library','an under_age person','an under_aged_person'])
  ('refuses "%s" as a minor',text=>{expect(refusalOf(text)?.code).toBe('minor');});
 it.each(['portrait of emma_watson','portrait_of_emma_watson','portrait of Jane_Example',
  'portrait of anya_taylor_joy','a celebrity_look_alike','portrait of @jo_smith'])
  ('refuses "%s" as a real person',text=>{expect(refusalOf(text)?.code).toBe('real_person');});
 it.each(['a 25_year_old woman, oil_painting','red_fox, snowy_forest'])
  ('gives no refusal for "%s"',text=>{expect(refusalOf(text)).toBeUndefined();});
});

describe('prepare for a cloud tool with underscore tags',()=>{
 const setup=()=>{
  const read=vi.fn(async(id:string)=>(
   {registration_state:'registered',health_status:'green',capability:{id}}));
  const sdk={search:vi.fn(async()=>[]),read,invoke:vi.fn(async()=>({}))};
  const capabilities=[
   {id:cloud,registered:true,health:'green',category:'image',description:'Image generation'}];
  return {hub:new PrimeHub({capabilities,sdk}),sdk};
 };
 it('refuses an adult brief before any broker call',async()=>{
  const {hub,sdk}=setup();
  const args={prompt:'1woman, completely_nude, oil_painting'};
  await expect(hub.prepare({target:'sdk',name:cloud,arguments:args})).rejects.toThrow();
  expect(sdk.read).not.toHaveBeenCalled();
  expect(sdk.invoke).not.toHaveBeenCalled();
 });
 it('keeps the arguments of an ordinary brief exactly as given',async()=>{
  const {hub}=setup();
  const args={prompt:'red_fox, snowy_forest'};
  const ticket=await hub.prepare({target:'sdk',name:cloud,arguments:args});
  expect(ticket.request).toEqual(
   {target:'sdk',name:cloud,arguments:{prompt:'red_fox, snowy_forest'}});
 });
});
