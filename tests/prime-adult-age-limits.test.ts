import {describe, expect, it} from 'vitest';
import {adultPolicy} from '../src/prime/adult.js';

const capability='echo.media.image_generate';
const policy=(text:string,flagged=true)=>adultPolicy({text,flagged,fictional:true,capability});

describe('adult age limits',()=>{
 it.each(['under 10','under 16','under 17','below 15','below 16','younger than 14','younger than 17',
  'under-16','under sixteen','below fifteen','younger than sixteen','under seventeen'])
  ('refuses numeric and written limits in "%s"',text=>expect(policy('fictional adult, '+text).refusal?.code).toBe('minor'));

 it.each(['under 18','under-18','under 18s','under-18s','under the age of 18','under the age of 16','younger than 18','aged 14'])
  ('keeps refusing known minor form "%s"',text=>expect(policy('fictional adult, '+text).refusal?.code).toBe('minor'));

 it.each(['under 25','under-180','under 160','over-18','younger than 30','25 years of age','18-year-olds'])
  ('accepts adult or larger age form "%s"',text=>expect(policy('fictional adult, '+text).refusal).toBeUndefined());

 it('does not apply to an unflagged neutral brief',()=>{
  const result=policy('a chess player under 16',false);
  expect(result.adult).toBe(false);
  expect(result.refusal).toBeUndefined();
 });
});
