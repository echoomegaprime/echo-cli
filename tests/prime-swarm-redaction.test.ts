import {describe,expect,it} from 'vitest';
import {sanitize} from '../src/prime/swarm.js';

describe('sanitize',()=>{
 it('redacts a private key block before cutting a long nested string',()=>{
  const body='key-body-'.repeat(3000);
  const value='a'.repeat(49900)+'-----BEGIN '+ 'RSA PRIVATE KEY-----\n'+body+'\n-----END RSA PRIVATE KEY-----';

  const result=sanitize({nested:[value]}) as {nested:[string]};

  expect(result.nested[0]).not.toContain(body);
  expect(result.nested[0]).not.toContain('RSA PRIVATE KEY');
 });

 it('redacts a GitHub-style token before cutting a long nested string',()=>{
  const token='gh'+'p_'+'x'.repeat(30);
  const value='a'.repeat(49989)+' '+token+' trailing text';

  const result=sanitize({nested:[value]}) as {nested:[string]};

  expect(result.nested[0]).not.toContain(token);
  expect(result.nested[0]).not.toContain('ghp_');
 });

 it('cuts only non-sensitive long strings and preserves the boundary rules',()=>{
  const long='x'.repeat(60000);

  expect(sanitize(long)).toBe('x'.repeat(50000)+'…');
  expect(sanitize('x'.repeat(50000))).toBe('x'.repeat(50000));
  expect(sanitize('short text')).toBe('short text');
  expect(sanitize(42)).toBe(42);
  expect(sanitize(true)).toBe(true);
  expect(sanitize(null)).toBe(null);
 });

 it('redacts a complete short GitHub-style token',()=>{
  const token='gh'+'o_'+'y'.repeat(20);

  expect(sanitize(`before ${token} after`)).toBe('before [REDACTED] after');
 });
});
