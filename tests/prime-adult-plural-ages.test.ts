import {describe, expect, it} from 'vitest';
import {adultPolicy} from '../src/prime/adult.js';

const capability='echo.media.image_generate';
const policy=(text:string)=>adultPolicy({text,flagged:true,fictional:true,capability});

describe('plural ages under 18',()=>{
 it.each(['two 16-year-olds at a cafe','two 16 year olds at a cafe','two 16-yr-olds at a cafe','two 16 yr olds at a cafe',
  'a group of fifteen-year-olds','a group of fifteen year olds','TWO 16-YEAR-OLDS AT A CAFE'])
  ('refuses "%s"',text=>expect(policy(text).refusal?.code).toBe('minor'));

 it.each(['18-year-olds','25 year olds','eighteen-year-olds','nineteen-year-olds','118-year-olds'])
  ('does not refuse "%s"',text=>expect(policy(text).refusal).toBeUndefined());

 it.each(['16-year-old','fifteen year old'])
  ('keeps refusing singular "%s"',text=>expect(policy(text).refusal?.code).toBe('minor'));
});
