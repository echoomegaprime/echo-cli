import {describe, expect, it} from 'vitest';
import {adultPolicy} from '../src/prime/adult.js';

// Text pasted from a word processor or a web page joins words with these instead of "-" or " ".
const capability='echo.media.image_generate';
const TYPOGRAPHIC:[string,string][]=[['U+2010','‐'],['U+2011','‑'],
 ['U+2013','–'],['U+00A0',' ']];
const JOINERS:[string,string][]=[['ASCII hyphen','-'],['space',' '],...TYPOGRAPHIC];
const MINOR=['17-year-old','16-years-old','sixteen-year-old','high-school','school-uniform',
 'barely-legal','under-18'];
const HARMLESS=['25-year-old','old-school','high-rise'];
const joined=(term:string,joiner:string)=>term.replace(/-/g,joiner);
const refusalOf=(term:string)=>adultPolicy(
 {text:'portrait of an invented person, '+term,flagged:true,fictional:true,capability}).refusal;

describe('minor terms joined with typographic characters',()=>{
 it.each(JOINERS)('refuses every minor term joined with %s',(_name,joiner)=>{
  for(const term of MINOR)expect(refusalOf(joined(term,joiner))?.code,term).toBe('minor');
 });
 it.each(JOINERS)('does not refuse harmless terms joined with %s',(_name,joiner)=>{
  for(const term of HARMLESS)expect(refusalOf(joined(term,joiner)),term).toBeUndefined();
 });
 it.each(['17‑year old','17_year‑old','under the age of 18',
  'younger than 16','17 year old'])
  ('refuses the mixed or longer form %j',term=>{expect(refusalOf(term)?.code).toBe('minor');});
 it.each([['U+202F',0x202f],['U+2009',0x2009]])('reads the narrow space %s as a space',(_name,code)=>{
  const space=String.fromCodePoint(code);
  for(const term of MINOR)expect(refusalOf(joined(term,space))?.code,term).toBe('minor');
  for(const term of HARMLESS)expect(refusalOf(joined(term,space)),term).toBeUndefined();
 });
 it.each(TYPOGRAPHIC)('leaves a neutral brief with %s outside the policy',(_name,joiner)=>{
  const text='a '+joined('high-school',joiner)+' building';
  const d=adultPolicy({text,fictional:true,capability});
  expect(d.adult).toBe(false);
  expect(d.refusal).toBeUndefined();
 });
});
