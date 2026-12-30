import { afterEach, expect, it, vi } from 'vitest';
import { LocalModel } from '../src/code/model.js';

const model='huihui_ai/Qwen3.8-abliterated:27b', origin='http://127.0.0.1:11501';
const message={role:'assistant',content:JSON.stringify({action:'tool',tool:'echo_cli',args:{operation:'nexus'}})};
const request=[{role:'user' as const,content:'Fleet status'}];
afterEach(()=>vi.unstubAllGlobals());

it.each([origin,'http://127.0.0.1:11502'])('uses the pinned FORGE 27B JSON endpoint at %s and parses a single controlled action',async(origin)=>{
  const send=vi.fn().mockResolvedValue(Response.json({model,choices:[{finish_reason:'stop',message}]}));
  vi.stubGlobal('fetch',send);
  const client=new LocalModel(origin,model);
  expect(await client.next(request)).toEqual(JSON.parse(message.content));
  expect(String(send.mock.calls[0][0])).toBe(origin+'/v1/chat/completions');
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({model,messages:request,stream:false,response_format:{type:'json_schema',json_schema:{name:'echo_code_action',strict:true,schema:{type:'object'}}}});
  expect(client.last).toEqual({requested:model,model,reported:true});
});
it('adds a single action boundary and rejects text wrapped around multiple actions',async()=>{
  const wrapped='<tool_call>\n'+message.content+'\n{"action":"final","content":"guessed"}';
  const send=vi.fn().mockResolvedValue(Response.json({model,choices:[{finish_reason:'stop',message:{...message,content:wrapped}}]}));
  vi.stubGlobal('fetch',send);
  const system={role:'system' as const,content:'Inspect only.'};
  await expect(new LocalModel(origin,model).next([system,...request])).rejects.toThrow('invalid action');
  expect(send).toHaveBeenCalledOnce();
  const sent=JSON.parse(send.mock.calls[0][1].body);
  expect(sent.messages[0].content).toContain('exactly ONE JSON object');
  expect(system.content).toBe('Inspect only.');
});
it.each([{model:'other',choices:[{finish_reason:'stop',message}]},{model,choices:[]},
  {model,choices:[{finish_reason:'length',message}]},{model,choices:[{finish_reason:'stop',message},{finish_reason:'stop',message}]},
  {model,choices:[{finish_reason:'stop',message:{...message,content:'{"action":"exec","cmd":"echo"}'}}]}])('rejects substituted, incomplete and invalid actions without retry',async body=>{
  const send=vi.fn().mockResolvedValue(Response.json(body));
  vi.stubGlobal('fetch',send);
  await expect(new LocalModel(origin,model).next(request)).rejects.toThrow();
  expect(send).toHaveBeenCalledOnce();
});
it('preserves the standard local protocol on other profiles',async()=>{
  const send=vi.fn().mockImplementation(()=>Promise.resolve(Response.json({model,done:true,message})));
  vi.stubGlobal('fetch',send);
  for(const client of [new LocalModel(origin,'other'),new LocalModel('http://localhost:11434',model)]) await client.next(request);
  expect(send.mock.calls.every(call=>String(call[0]).endsWith('/api/chat'))).toBe(true);
});
