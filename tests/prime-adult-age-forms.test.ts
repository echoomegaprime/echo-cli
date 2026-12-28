import {describe, expect, it} from 'vitest';
import {adultPolicy} from '../src/prime/adult.js';

// Ages written as a field ("age: 16") or as "years of age". The request is flagged and attested, so only the age can refuse it.
const capability='echo.media.image_generate';
const refusalOf=(age:string)=>
 adultPolicy({text:'portrait of an invented person, '+age,flagged:true,fictional:true,capability}).refusal;
const WORDS=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve',
 'thirteen','fourteen','fifteen','sixteen','seventeen'];

describe('ages under 18 written as a field or as years of age',()=>{
 it('refuses every age from 0 to 17 in both forms',()=>{
  for(const [n,word] of WORDS.entries())
   for(const text of [`age: ${n}`,`age:${n}`,`Age: ${n}`,`AGE: ${n}`,`${n} years of age`,`${word} years of age`])
    expect(refusalOf(text)?.code,text).toBe('minor');
 });
 it.each(['age : 16','age: sixteen','age: 16, red hair','age:16,165cm','age:16,165 cm','Sixteen Years of Age',
  '16-years-of-age','1 year of age','a pretty sixteen years of age'])
  ('refuses "%s"',text=>{expect(refusalOf(text)?.code).toBe('minor');});
 it.each(['age: 18','age:18','Age: 25','age: 116','age: 1,200','age: eighteen','age: twenty-one','age: one hundred',
  '18 years of age','25 years of age','116 years of age','eighteen years of age','twenty-one years of age',
  'thirty five years of age','one hundred and sixteen years of age','page: 12','image: 5'])
  ('does not refuse "%s"',text=>{expect(refusalOf(text)).toBeUndefined();});
 it('keeps the result of the forms it already knew',()=>{
  for(const text of ['aged 14','a 16 year old'])expect(refusalOf(text)?.code,text).toBe('minor');
  for(const text of ['aged 25','a 30 year old'])expect(refusalOf(text),text).toBeUndefined();
 });
 it('leaves a request that is not an adult brief outside the policy',()=>{
  for(const age of ['age: 16','16 years of age','sixteen years of age']){
   const d=adultPolicy({text:'a chess player, '+age,flagged:false,fictional:true,capability});
   expect(d.adult,age).toBe(false);
   expect(d.refusal,age).toBeUndefined();
  }
 });
});
