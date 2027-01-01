import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {isAbsolute} from 'node:path';
/**
 * Same-origin relay between the page's Lyra embed and the on-host Lyra Inject bridge. The embed reports what the page shows
 * and runs the actions it is handed, so only the signed-in primary owner's page takes part. The bridge credential stays in
 * this process: the page never holds one, and whatever a caller puts in the credential headers is ignored.
 */
export interface InjectConfig {url:string;surface:string;tokenFile:string}
export function parseInjectConfig(value:unknown):InjectConfig{
 const bad=(why:string)=>new Error('Invalid inject configuration: '+why);
 if(!value||typeof value!=='object'||Array.isArray(value))throw bad('must be an object');
 const input=value as Record<string,unknown>;
 for(const key of Object.keys(input))if(!['url','surface','tokenFile'].includes(key))throw bad('unknown field '+key);
 let url:URL;try{url=new URL(String(input.url));}catch{throw bad('url is not a URL');}
 if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw bad('url must be a plain loopback http origin');
 if(typeof input.surface!=='string'||!/^[a-z0-9-]{1,64}$/.test(input.surface))throw bad('surface is not a surface id');
 if(typeof input.tokenFile!=='string'||!isAbsolute(input.tokenFile))throw bad('tokenFile must be an absolute path');
 return {url:url.origin,surface:input.surface,tokenFile:input.tokenFile};
}
/** A screenshot answer is a data URL of the whole window; anything above this is not one. */
const MAX_BODY=8*1024*1024;
/** The embed reports every page change; the account is re-read at most this often per session. */
const OWNER_MEMO_MS=15000;
const ROUTES=new Map([['/api/surface/register','POST'],['/api/surface/state','POST'],['/api/surface/events','POST'],['/api/surface/result','POST'],['/api/surface/poll','GET']]);
/** What the embed understands as "stand down": it stops, shows nothing and does not retry until it is revived. */
const STAND_DOWN={revoked:true,actions:[]};

export class InjectRelay {
 private readonly owners=new Map<string,{until:number;owner:Promise<boolean>}>();
 constructor(private readonly config:InjectConfig|undefined,private readonly isOwner:(req:IncomingMessage)=>Promise<boolean>){}

 private owner(req:IncomingMessage):Promise<boolean>{
  const now=Date.now(),key=createHash('sha256').update(req.headers.cookie??'').digest('hex');
  for(const [id,entry] of this.owners)if(entry.until<=now)this.owners.delete(id);
  const known=this.owners.get(key);if(known)return known.owner;
  const owner=this.isOwner(req).catch(()=>false);
  if(this.owners.size<256)this.owners.set(key,{until:now+OWNER_MEMO_MS,owner});
  return owner;
 }

 /** `samePage`: the request carries this server's page session and comes from its own origin. */
 async handle(req:IncomingMessage,res:ServerResponse,target:string,samePage:boolean):Promise<void>{
  const answer=(status:number,value:unknown)=>{if(!res.headersSent&&!res.destroyed){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8',...(status===413?{Connection:'close'}:{})});res.end(JSON.stringify(value));}};
  if(ROUTES.get(target)!==req.method){answer(404,{error:'Not found'});return;}
  if(!this.config||!samePage||!await this.owner(req)){req.resume();answer(200,STAND_DOWN);return;}
  const gone=new AbortController();res.once('close',()=>{if(!res.writableEnded)gone.abort();});
  try{
   const chunks:Buffer[]=[];let size=0;
   for await(const part of req){size+=(part as Buffer).length;if(size>MAX_BODY){answer(413,{error:'Request too large'});return;}chunks.push(part as Buffer);}
   const token=(await readFile(this.config.tokenFile,'utf8')).trim();
   const reply=await fetch(this.config.url+target,{method:req.method,signal:gone.signal,headers:{'Content-Type':'application/json','X-Inject-Surface':this.config.surface,'X-Inject-Token':token},...(req.method==='POST'?{body:Buffer.concat(chunks)}:{})});
   answer(reply.status,await reply.json());
  }catch{answer(502,{error:'Lyra bridge unavailable'});}
 }
}
