import {describe,expect,it} from 'vitest';
import {ContinuityClient,type ContinuityInvoker} from '../src/code/continuity.js';

const HIDDEN='blue harbor lantern';
const OTHER='green meadow kettle';
const MARKER='[REDACTED]';
const envelope=(result:unknown)=>({ok:true,sdk_result:{status:'ok',result:{status_code:200,
  body:{ok:true,service:'echo-continuity-fabric-mcp',result}}}});
async function recall(events:Record<string,unknown>[]) {
  const invoke:ContinuityInvoker=async()=>envelope({events});
  const result=await new ContinuityClient(invoke).recall('project');
  expect(result).toMatchObject({untrusted:true,truncated:false});
  return {context:result.context,events:JSON.parse(result.context).events as unknown};
}

describe('continuity recall of lists in named secret fields',()=>{
  it.each([
    'password','passphrase','db_password','client_secret','Authorization',
    'api_key','private_key','secret_key','access_token','refresh_token',
  ])('hides every text in a list and in nested lists under %s',async name=>{
    const result=await recall([{id:'evt-1',[name]:[HIDDEN,[OTHER,[HIDDEN]],OTHER]}]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.context).not.toContain(OTHER);
    expect(result.events).toEqual([{id:'evt-1',[name]:[MARKER,[MARKER,[MARKER]],MARKER]}]);
  });

  it('hides lists under a named field inside other objects and lists of the event',async()=>{
    const result=await recall([{
      id:'evt-1',
      payload:{settings:{db_password:[HIDDEN,[OTHER]],host:'local'}},
      items:[[{api_key:[HIDDEN],label:'second'}]],
    }]);
    expect(result.events).toEqual([{
      id:'evt-1',
      payload:{settings:{db_password:[MARKER,[MARKER]],host:'local'}},
      items:[[{api_key:[MARKER],label:'second'}]],
    }]);
  });

  it('keeps the length, the order and every item that is not a filled text',async()=>{
    const result=await recall([{password:['',HIDDEN,null,42,0,true,false,[],['',OTHER,null]]}]);
    expect(result.events).toEqual([
      {password:['',MARKER,null,42,0,true,false,[],['',MARKER,null]]},
    ]);
  });

  it('treats an object inside such a list by its own field names',async()=>{
    const result=await recall([{
      db_password:[
        {label:'main',password:HIDDEN,hosts:['first host',['second host']]},
        [{note:'kept',refresh_token:[OTHER]}],
        HIDDEN,
      ],
    }]);
    expect(result.events).toEqual([{
      db_password:[
        {label:'main',password:MARKER,hosts:['first host',['second host']]},
        [{note:'kept',refresh_token:[MARKER]}],
        MARKER,
      ],
    }]);
  });

  it('keeps lists under ordinary names and names that only resemble a secret name',async()=>{
    const events=[{
      id:'evt-1',tags:[HIDDEN,[OTHER]],password_hint:[HIDDEN],secretary:[HIDDEN,[OTHER]],
    }];
    expect((await recall(events)).events).toEqual(events);
  });

  it('still hides a credential written inside a text of an ordinary list',async()=>{
    const result=await recall([{notes:['remember api_key=lantern today']}]);
    expect(result.events).toEqual([{notes:['remember api_key=[REDACTED] today']}]);
  });

  it('still hides a single text and goes by the own names of a direct object',async()=>{
    const result=await recall([{
      password:HIDDEN,secret:{note:'kept',tags:['first','second'],password:[HIDDEN]},
    }]);
    expect(result.events).toEqual([{
      password:MARKER,secret:{note:'kept',tags:['first','second'],password:[MARKER]},
    }]);
  });
});
