import {describe,expect,it} from 'vitest';
import {BotsError,parseBotCreate,parseBotSchedule,parseBotUpdate} from '../src/prime/bots.js';

const cron=(value:string)=>({cron:value,tz:'UTC'});

describe('bot cron steps',()=>{
 it('rejects zero steps in every field and expression form',()=>{
  const fields=['*/0','*/00','1/0','1/000','1-5/0','1,2/0'];
  for(const field of [0,1,2,3,4]){
   for(const expression of fields){
    const values=['0','0','0','0','0'];
    values[field]=expression;
    expect(()=>parseBotSchedule(cron(values.join(' ')))).toThrow(BotsError);
    expect(()=>parseBotSchedule(cron(values.join(' ')))).toThrow(expect.objectContaining({status:400}));
   }
  }
 });

 it('rejects zero steps through create and update',()=>{
  const schedule=cron('*/0 9 * * *');
  expect(()=>parseBotCreate({name:'Morning',agent:'scout',schedule},0)).toThrow(expect.objectContaining({status:400}));
  expect(()=>parseBotUpdate({schedule})).toThrow(expect.objectContaining({status:400}));
 });

 it('keeps positive steps and the trimmed cron defaults',()=>{
  const value='  */15 0-23/2 1,2/3 * 0-7/2  ';
  expect(parseBotSchedule(cron(value))).toEqual({cron:value.trim(),tz:'UTC',missed:'skip'});
 });
});
