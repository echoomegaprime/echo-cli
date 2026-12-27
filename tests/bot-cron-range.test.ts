import {describe,expect,it} from 'vitest';
import {BotsError,parseBotCreate,parseBotSchedule,parseBotUpdate} from '../src/prime/bots.js';

const cron=(value:string)=>({cron:value,tz:'UTC'});

describe('bot cron ranges',()=>{
 it('rejects impossible values in each cron field',()=>{
  for(const value of ['60 9 * * *','0 24 * * *','0 9 0 * *','0 9 32 * *','0 9 * 0 *','0 9 * 13 *','0 9 * * 8']){
   expect(()=>parseBotSchedule(cron(value))).toThrow(expect.objectContaining({status:400}));
  }
 });

 it('rejects impossible values in lists and range endpoints',()=>{
  for(const value of ['0,60 9 * * *','0 9 1-32 * *','0 9 * 1-13 *','0 9 * * 1-8']){
   expect(()=>parseBotSchedule(cron(value))).toThrow(BotsError);
  }
 });

 it('applies cron validation to create and update',()=>{
  const schedule=cron('0 24 * * *');
  expect(()=>parseBotCreate({name:'Morning',agent:'scout',schedule},0)).toThrow(expect.objectContaining({status:400}));
  expect(()=>parseBotUpdate({schedule})).toThrow(expect.objectContaining({status:400}));
 });

 it('keeps valid cron text and accepts lists, ranges, and steps',()=>{
  const value='  */15 0-23/2 1-31 * 0-7/2  ';
  expect(parseBotSchedule(cron(value))).toEqual({cron:value.trim(),tz:'UTC',missed:'skip'});
  const minutes=Array.from({length:60},(_,index)=>index).join(',');
  const hours=Array.from({length:24},(_,index)=>index).join(',');
  expect(parseBotSchedule(cron(`${minutes} ${hours} * * *`))).toMatchObject({cron:`${minutes} ${hours} * * *`});
 });

 it('rejects cron text without five fields',()=>{
  expect(()=>parseBotSchedule(cron('0 9 * *'))).toThrow(expect.objectContaining({status:400}));
 });
});
