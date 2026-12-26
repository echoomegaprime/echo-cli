import {describe,expect,it} from 'vitest';
import {ContinuityClient,type ContinuityInvoker} from '../src/code/continuity.js';
import {EcfTools} from '../src/code/tools/ecf.js';

const envelope=(result:unknown)=>({ok:true,sdk_result:{status:'ok',result:{status_code:200,body:{ok:true,service:'echo-continuity-fabric-mcp',result}}}});
const context={owner:true,prompt:'Recall context',sessionId:'session-1'};
function clientWith(events:Record<string,unknown>[]) {
  const invoke:ContinuityInvoker=async()=>envelope({events});
  return new ContinuityClient(invoke);
}

describe('continuity recall redaction',()=>{
  it('redacts quoted and unquoted secrets before producing valid JSON',async()=>{
    const client=clientWith([
      {id:'evt-quoted',content_text:'ordinary text; password: "quoted-secret"'},
      {id:'evt-unquoted',content_text:'ordinary text; api_key=unquoted-secret'},
      {id:'evt-plain',content_text:'ordinary text without a secret'},
    ]);
    const result=await client.recall('project');
    expect(result).toMatchObject({untrusted:true,truncated:false});
    expect(result.context).not.toContain('quoted-secret');
    expect(result.context).not.toContain('unquoted-secret');
    expect(result.context).toContain('[REDACTED]');
    expect(JSON.parse(result.context)).toEqual({events:[
      {id:'evt-quoted',content_text:'ordinary text; password: "[REDACTED]"'},
      {id:'evt-unquoted',content_text:'ordinary text; api_key=[REDACTED]'},
      {id:'evt-plain',content_text:'ordinary text without a secret'},
    ]});
  });

  it('keeps redaction out of the tool result and emitted events',async()=>{
    const events:unknown[]=[];
    const tools=new EcfTools(clientWith([{id:'evt-1',content_text:'password: "event-secret"'}]),event=>events.push(event));
    const result=await tools.recall({query:'project'},context);
    const serialized=JSON.stringify({result,events});
    expect(serialized).not.toContain('event-secret');
    expect(serialized).toContain('[REDACTED]');
    expect(result).toMatchObject({state:'returned',untrusted:true});
  });

  it('preserves the 8000 character bound and truncation marker',async()=>{
    const result=await clientWith([{id:'evt-long',content_text:'x'.repeat(8100)}]).recall('project');
    expect(result.context).toHaveLength(8000);
    expect(result.truncated).toBe(true);
    expect(result.untrusted).toBe(true);
  });
});
