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

describe('continuity recall of secret keys and secret access keys in named fields',()=>{
  it.each([
    'secret_key','secret-key','secretKey','secretkey','SecretKey','SECRET_KEY',
    'secret_access_key','secret-access-key','secretAccessKey','SecretAccessKey',
    'secretaccesskey','SECRET_ACCESS_KEY',
    'aws_secret_access_key','AWS_SECRET_ACCESS_KEY','awsSecretAccessKey',
    'django_secret_key','X-Secret-Key','service.secret_key',
  ])('hides the text in %s and keeps the field name',async name=>{
    const result=await recall([{id:'evt-1',[name]:HIDDEN}]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{id:'evt-1',[name]:MARKER}]);
  });

  it.each(['password','client_secret','api_key','private_key','refresh_token'])(
    'still hides the text in %s',async name=>{
      const result=await recall([{id:'evt-1',[name]:HIDDEN}]);
      expect(result.context).not.toContain(HIDDEN);
      expect(result.events).toEqual([{id:'evt-1',[name]:MARKER}]);
    });

  it('hides named values in nested objects and in objects inside lists',async()=>{
    const result=await recall([{
      id:'evt-1',
      payload:{storage:{aws_secret_access_key:HIDDEN,host:'local'}},
      items:[{secret_key:HIDDEN},[{SecretAccessKey:HIDDEN,label:'second'}]],
      secretKey:{note:'kept',secret_key:HIDDEN},
    }]);
    expect(result.context).not.toContain(HIDDEN);
    expect(result.events).toEqual([{
      id:'evt-1',
      payload:{storage:{aws_secret_access_key:MARKER,host:'local'}},
      items:[{secret_key:MARKER},[{SecretAccessKey:MARKER,label:'second'}]],
      secretKey:{note:'kept',secret_key:MARKER},
    }]);
  });

  it.each(['secret_key','secretAccessKey','aws_secret_access_key'])(
    'keeps empty text, numbers, booleans and null in %s',async name=>{
      const events=['',42,0,true,false,null].map(value=>({id:'evt-1',[name]:value}));
      expect((await recall(events)).events).toEqual(events);
    });

  it('keeps fields that only begin with such a name and ordinary fields',async()=>{
    const events=[{
      id:'evt-1',secret_key_id:'key-7',secret_key_path:'keys/main',secretAccessKeyId:'key-8',
      public_key:HIDDEN,access_key_id:'key-9',
      content_text:'The secret key was changed on Monday',
    }];
    expect((await recall(events)).events).toEqual(events);
  });
});
