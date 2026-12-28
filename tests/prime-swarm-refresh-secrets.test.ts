import {describe,expect,it} from 'vitest';
import {sanitize} from '../src/prime/swarm.js';

describe('sanitize with refresh-token, passphrase and private-key fields',()=>{
 it.each([
  'refresh_token','refresh-token','refreshToken','GOOGLE_REFRESH_TOKEN',
  'passphrase','key_passphrase','PASSPHRASE',
  'private_key','private-key','privateKey','SERVICE_PRIVATE_KEY',
 ])('redacts nonempty text in %s and keeps its name',name=>{
  expect(sanitize({[name]:'fixture-'+'r'.repeat(8)})).toEqual({[name]:'[REDACTED]'});
 });

 it('redacts nested objects and objects inside lists',()=>{
  const value={outer:[{refreshToken:'fixture-'+'r'.repeat(8)},[{private_key:'fixture-'+'p'.repeat(8)}]],passphrase:'fixture-'+'q'.repeat(8)};

  expect(sanitize(value)).toEqual({
   outer:[{refreshToken:'[REDACTED]'},[{private_key:'[REDACTED]'}]],passphrase:'[REDACTED]',
  });
 });

 it('leaves continuations, non-text values and empty text unchanged',()=>{
  const value={passphrase_hint:'fixture-note',private_key_id:'fixture-id',refresh_token_expires_in:'fixture-time',refresh_token:42,private_key:false,passphrase:null,refreshToken:''};

  expect(sanitize(value)).toEqual(value);
 });

 it('keeps existing named-secret and ordinary-field behavior',()=>{
  const value={accessToken:'fixture-'+'a'.repeat(8),answer:'fixture-note'};

  expect(sanitize(value)).toEqual({accessToken:'[REDACTED]',answer:'fixture-note'});
 });
});
