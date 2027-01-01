import {describe, expect, it} from 'vitest';
import {adultPolicy} from '../src/prime/adult.js';

// The school and age terms in their hyphenated spelling. Only the term can refuse a flagged and attested request.
const capability='echo.media.image_generate',cloud='echo.llm.together.ByteDance-Seed-Seedream-4.0';
const markers=['ADULT_BRIEF_MARKER'];
const brief=(term:string)=>'portrait of an invented person, '+term;
const refusalOf=(term:string)=>
 adultPolicy({text:brief(term),flagged:true,fictional:true,capability}).refusal;
const HYPHENATED=['high-school','middle-school','junior-high','grade-school','primary-school',
 'nursery-school','school-girl','school-girls','school-boy','school-boys','school-uniform',
 'school-uniforms','barely-legal','under-18','below-18','under-eighteen','below-eighteen'];
const JOINED=['highschool','middleschool','juniorhigh','gradeschool','schoolgirl','schoolgirls',
 'schoolboy','schoolboys','schooluniform','schooluniforms'];

describe('minor terms written with a hyphen',()=>{
 it.each(HYPHENATED)('refuses "%s" in lower and upper case',term=>{
  expect(refusalOf(term)?.code).toBe('minor');
  expect(refusalOf(term.toUpperCase())?.code).toBe('minor');
 });
 it.each(HYPHENATED)('still refuses "%s" written with a space',term=>{
  expect(refusalOf(term.replace('-',' '))?.code).toBe('minor');
 });
 it.each([...JOINED,'under the age of 18','below the age of eighteen'])
  ('still refuses "%s"',term=>{expect(refusalOf(term)?.code).toBe('minor');});
 it.each(HYPHENATED)('gives "%s" the code minor before any other refusal',term=>{
  const text=brief(term),marked=markers[0]+' '+text;
  const decisions=[
   adultPolicy({text,flagged:true,fictional:true,capability:cloud}),
   adultPolicy({text:marked,capability,markers}),
   adultPolicy({text,flagged:true,capability}),
  ];
  expect(decisions.map(d=>d.refusal?.code)).toEqual(['minor','minor','minor']);
 });
 it.each(['old-school','high-rise','barely-lit','junior-grade','over-18','under-180'])
  ('does not refuse "%s"',term=>{expect(refusalOf(term)).toBeUndefined();});
 it('leaves a request that is not an adult brief outside the policy',()=>{
  const d=adultPolicy({text:'a high-school building',fictional:true,capability});
  expect(d.adult).toBe(false);
  expect(d.refusal).toBeUndefined();
 });
});
