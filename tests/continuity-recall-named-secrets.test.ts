import {describe,expect,it} from 'vitest';
import {ContinuityClient,type ContinuityInvoker} from '../src/code/continuity.js';

const HIDDEN='blue harbor lantern';
const MARKER='[REDACTED]';
const envelope=(result:unknown)=>({ok:true,sdk_result:{status:'ok',result:{status_code:200,
  body:{ok:true,service:'echo-continuity-fabric-mcp',result}}}});
async function recall(events:Record<string,unknown>[]) {
  const invoke:ContinuityInvoker=async()=>envelope({events});
  const result=await new ContinuityClient(invoke).recall('project');
  expect(result).toMatchObject({untrusted:true,truncated:false});
  return {context:result.context,events:JSON.parse(result.context).events as unknown};
}

describe('continuity recall of values in named secret fields',()=>{
  it.each([
    'password','secret','authorization','api_key','api-key','apiKey',
    'access_token','access-token','accessToken',
    'db_password','client_secret','Authorization','DB_PASSWORD','serviceApiKey','X-Api-Key',
  ])('hides the text in %s and keeps the field name',async name=>{
    const result=await recall([{id:'evt-1',[name]:HIDDEN}]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{id:'evt-1',[name]:MARKER}]);
  });

  it('hides named values in nested objects and in objects inside lists',async()=>{
    const result=await recall([{
      id:'evt-1',
      payload:{settings:{db_password:HIDDEN,host:'local'}},
      items:[{client_secret:HIDDEN},[{apiKey:HIDDEN,label:'second'}]],
      secret:{note:'kept',password:HIDDEN},
    }]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{
      id:'evt-1',
      payload:{settings:{db_password:MARKER,host:'local'}},
      items:[{client_secret:MARKER},[{apiKey:MARKER,label:'second'}]],
      secret:{note:'kept',password:MARKER},
    }]);
  });

  it('keeps numbers, booleans, null and empty text in named fields',async()=>{
    const events=[{password:42,secret:false,has_secret:true,api_key:null,accessToken:''}];
    expect((await recall(events)).events).toEqual(events);
  });

  it('keeps fields with other names and ordinary text',async()=>{
    const events=[{
      id:'evt-1',password_hint:HIDDEN,secretary:HIDDEN,api_key_count:3,
      content_text:'The password was changed on Monday',
    }];
    expect((await recall(events)).events).toEqual(events);
  });

  it('still hides a credential written inside ordinary text',async()=>{
    const result=await recall([{id:'evt-1',note:'remember api_key=lantern today'}]);
    expect(result.events).toEqual([{id:'evt-1',note:'remember api_key=[REDACTED] today'}]);
  });
});
