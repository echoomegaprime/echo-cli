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

describe('continuity recall of refresh tokens, passphrases and private keys in named fields',()=>{
  it.each([
    'refresh_token','refresh-token','refreshToken','REFRESH_TOKEN','google_refresh_token',
    'passphrase','Passphrase','PASSPHRASE','key_passphrase','key-passphrase','keyPassphrase',
    'private_key','private-key','privateKey','PRIVATE_KEY','service_private_key',
  ])('hides the text in %s and keeps the field name',async name=>{
    const result=await recall([{id:'evt-1',[name]:HIDDEN}]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{id:'evt-1',[name]:MARKER}]);
  });

  it.each(['password','client_secret','authorization','api_key','access_token'])(
    'still hides the text in %s',async name=>{
      const result=await recall([{id:'evt-1',[name]:HIDDEN}]);
      expect(result.context).not.toContain(HIDDEN);
      expect(result.events).toEqual([{id:'evt-1',[name]:MARKER}]);
    });

  it('hides named values in nested objects and in objects inside lists',async()=>{
    const result=await recall([{
      id:'evt-1',
      payload:{login:{refresh_token:HIDDEN,host:'local'}},
      items:[{key_passphrase:HIDDEN},[{privateKey:HIDDEN,label:'second'}]],
      private_key:{note:'kept',passphrase:HIDDEN},
    }]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{
      id:'evt-1',
      payload:{login:{refresh_token:MARKER,host:'local'}},
      items:[{key_passphrase:MARKER},[{privateKey:MARKER,label:'second'}]],
      private_key:{note:'kept',passphrase:MARKER},
    }]);
  });

  it.each(['refresh_token','passphrase','private_key'])(
    'keeps empty text, numbers, booleans and null in %s',async name=>{
      const events=['',42,0,true,false,null].map(value=>({id:'evt-1',[name]:value}));
      expect((await recall(events)).events).toEqual(events);
    });

  it('keeps fields that only begin with such a name and ordinary fields',async()=>{
    const events=[{
      id:'evt-1',refresh_token_expires_at:'Monday',passphrase_hint:HIDDEN,private_key_id:'key-7',
      content_text:'The passphrase was changed on Monday',
    }];
    expect((await recall(events)).events).toEqual(events);
  });
});
