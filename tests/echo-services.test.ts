import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuildReader } from '../src/code/cli-reader.js';
import { EchoServices } from '../src/code/echo-services.js';
import { StdioMcp } from '../src/prime/stdio.js';
import type { SdkBroker } from '../src/prime/hub.js';

const scope = (id: string) => ({
  context: 'context.read', knowledge: 'knowledge.read', crystal: 'crystal.read', brain: 'brain.read',
  continuity: 'continuity.read', swarm: 'swarm.read', fusion: 'tier:0', nexus: 'monitor.read',
  forgeplugin: 'forge_plugins.read', buildtracker: 'tier:0', certforge: 'certforge.read',
} as Record<string, string>)[id.split('.')[1]];
const detail = (id: string) => ({
  registration_state: 'registered', health_status: 'green',
  capability: { id, tier: 0, required_scope: scope(id), verb: id.split('.').at(-1), description: 'Read only',
    params: [{ name: 'query', type: 'string', required: true, default: 'hidden' }], examples: 'hidden' },
});
const fake = (body: unknown = {}) => {
  const broker = {
    search: vi.fn<SdkBroker['search']>().mockResolvedValue([]),
    read: vi.fn<SdkBroker['read']>().mockImplementation(async id => detail(id)),
    invoke: vi.fn<SdkBroker['invoke']>().mockResolvedValue(body),
  };
  return { broker, services: new EchoServices(broker) };
};
afterEach(() => vi.unstubAllGlobals());

describe('Echo Code live services', () => {
  it('reopens a lost SDK transport only on the next request and shares the replacement', async () => {
    // The first child completes the handshake and one read, then loses framing.
    const server = `
      import {createInterface} from 'node:readline';
      createInterface({input:process.stdin}).on('line', line => {
        const {method,id,params}=JSON.parse(line);
        const send = result => console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
        if (method==='initialize') send({protocolVersion:'2024-11-05',capabilities:{tools:{}}});
        if (method==='tools/list') send({tools:['sdk_search','sdk_read','sdk_invoke'].map(name=>({name,inputSchema:{}}))});
        if (method==='tools/call') {
          if (params.arguments.query==='broken') console.log('malformed');
          else send({structuredContent:{results:[]}});
        }
      });
    `;
    const open = StdioMcp.connect.bind(StdioMcp);
    const connect = vi.spyOn(StdioMcp, 'connect').mockImplementation(() =>
      open({command:process.execPath,args:['--input-type=module','-e',server]},5000));
    const services = new EchoServices(undefined, true);
    try {
      expect(await services.command('/sdk search first')).toMatchObject({ok:true});
      expect(await services.command('/sdk search broken')).toMatchObject({ok:false});
      expect(connect).toHaveBeenCalledOnce();
      const reads = await Promise.all([services.command('/sdk search one'),services.command('/sdk search two')]);
      expect(reads).toMatchObject([{ok:true},{ok:true}]);
      expect(connect).toHaveBeenCalledTimes(2);
      services.close();
      expect(await services.command('/sdk search after')).toMatchObject({ok:false});
      expect(connect).toHaveBeenCalledTimes(2);
    } finally { services.close(); connect.mockRestore(); }
  });

  it('charges tool work but not pauses for model inference or operator approval', async () => {
    let now=1000;
    const clock=vi.spyOn(Date,'now').mockImplementation(()=>now);
    try {
      const {services,broker}=fake();
      broker.search.mockImplementation(async()=>{ now+=15000; return []; });
      const turn=services.forTurn();
      const read=(query:string)=>turn.execute({action:'tool',tool:'echo_services',args:{operation:'search',query}});
      expect(turn.instructions()).toContain('30 s of tool time');
      expect(await read('first')).toMatchObject({result:{ok:true}});
      now+=90000;
      expect(await read('second')).toMatchObject({result:{ok:true}});
      expect(await read('third')).toMatchObject({result:{ok:false,error:expect.stringContaining('Tool budget exhausted')}});
      expect(broker.search).toHaveBeenCalledTimes(2);
    } finally { clock.mockRestore(); }
  });

  it('keeps exact identifier case through failed reads, same-step keys and subsequent deduplication', async () => {
    const {services,broker}=fake({plans:[],selected:{id:'CaseID'}});
    const turn=services.forTurn();
    const plan=(query:string)=>turn.execute({action:'tool',tool:'echo_cli',args:{operation:'plan',query}});
    expect(await plan('caseid')).toMatchObject({result:{ok:false}});
    expect(await plan('CaseID')).toMatchObject({result:{ok:true}});
    expect(await plan('CaseID')).toMatchObject({result:{ok:true,deduplicated:true}});
    expect(broker.invoke).toHaveBeenCalledTimes(2);
    const show=(query:string)=>({tool:'echo_services',args:{operation:'show',query}});
    await turn.execute({action:'tools',calls:[show('echo.CaseID'),show('echo.caseid'),show('echo.CaseID')]});
    expect(broker.read.mock.calls.slice(-2).map(([id])=>id)).toEqual(['echo.CaseID','echo.caseid']);
    expect(turn.used).toBe(4);
  });

  it('leaves unrelated lines and an untouched model turn entirely offline', async () => {
    const { services, broker } = fake();
    expect(await services.command('/finisher orders')).toBeUndefined();
    expect(await services.command('/sdkx')).toBeUndefined();
    expect(services.forTurn().instructions()).toContain('echo_services');
    expect(broker.search).not.toHaveBeenCalled();
    expect(broker.read).not.toHaveBeenCalled();
    expect(broker.invoke).not.toHaveBeenCalled();
  });

  it('lists bounded live metadata without calling arbitrary catalog entries', async () => {
    const { services, broker } = fake();
    broker.search.mockResolvedValue(Array.from({length: 32}, (_,i) => ({
      id: 'echo.example.' + i, description: 'x'.repeat(400), tier: 0, registered: true, category: 'example', health: 'green',
    })));
    const reply = await services.command('/sdk search example');
    expect(reply).toMatchObject({ok: true, untrusted: true, truncated: true});
    expect(JSON.stringify(reply).length).toBeLessThan(6000);
    expect(broker.search).toHaveBeenCalledWith('example');
    const metadata = await services.show('echo.context.recall');
    expect(metadata).toMatchObject({registered:true, tier:0, health:'green', scope:'context.read',
      params:[{name:'query',type:'string',required:true}]});
    expect(JSON.stringify(metadata)).not.toContain('hidden');
    await expect(services.read('echo.example.1',{})).rejects.toThrow();
    expect(broker.invoke).not.toHaveBeenCalled();
  });

  it.each([
    {registration_state:'unknown'}, {health_status:'red'}, {health_status:'unknown'},
    {capability:{...detail('echo.context.recall').capability, tier:1}},
    {capability:{...detail('echo.context.recall').capability, tier:null}},
    {capability:{...detail('echo.context.recall').capability, verb:'capture'}},
    {capability:{...detail('echo.context.recall').capability, required_scope:'other'}},
    {capability:detail('echo.brain.search').capability},
  ])('requires exact verified green read contracts before dispatch (%#)', async changes => {
    const { services, broker } = fake();
    broker.read.mockResolvedValue({...detail('echo.context.recall'), ...changes});
    expect(await services.command('/memory docs')).toMatchObject({ok:false});
    expect(broker.invoke).not.toHaveBeenCalled();
  });

  it.each([
    ['/memory example','echo.context.recall',{data:[{content:'match', metadata:'hidden'}]}],
    ['/crystal example','echo.crystal.search',{hits:[{summary:'match', internal:'hidden'}]}],
    ['/brain example','echo.brain.search',{hits:[{content:'match', embedding:'hidden'}]}],
    ['/knowledge example','echo.knowledge.search',{hits:[{snippet:'match',body:'hidden'}]}],
    ['/ecf recall example','echo.continuity.recall',{ok:true,service:'echo-continuity-fabric-mcp',result:{events:[{content_text:'match', metadata:'hidden'}]}}],
  ] as const)('reads %s via the verified owner and only projects excerpts', async(line, id, body) => {
    const { services, broker } = fake(body);
    const result=await services.command(line);
    expect(result).toMatchObject({ok:true,untrusted:true,source:id});
    expect(JSON.stringify(result)).toContain('match');
    expect(JSON.stringify(result)).not.toContain('hidden');
    expect(broker.invoke).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      capability:id, params:expect.objectContaining({query:'example',command:id.split('.').at(-1)}),
    }),expect.objectContaining({signal:expect.any(AbortSignal)}));
  });

  it('refuses wrong service identities and malformed results instead of inventing empty searches', async () => {
    const { services, broker } = fake({ok:true,service:'wrong',result:{events:[]}});
    expect(await services.command('/ecf example')).toMatchObject({ok:false});
    broker.invoke.mockResolvedValue({ok:true});
    expect(await services.command('/crystal example')).toMatchObject({ok:false});
  });

  it('uses explicit Nexus, Swarm and Maximalist contracts and excludes addresses', async () => {
    const { services, broker } = fake({ok:true,nodes:[{name:'FORGE',reachable:true,lan_ip:'hidden'}]});
    const nexus = await services.command('/nexus');
    expect(nexus).toMatchObject({ok:true,source:'echo.nexus'});
    expect(JSON.stringify(nexus)).not.toContain('hidden');
    broker.invoke.mockResolvedValue({ok:true,healthy:3});
    expect(await services.command('/swarm status')).toMatchObject({ok:true,source:'echo.swarm.health'});
    broker.invoke.mockResolvedValue({profile:'MAXIMALIST_RECONSTRUCTED',historical_parity:false,service:'echo-fusion-worker',ok:true,ready:true});
    expect(await services.command('/maximalist status')).toMatchObject({ok:true,source:'echo.fusion.maximalist.health'});
    expect(broker.invoke.mock.calls.at(-1)?.[0].params).toEqual({});
    broker.invoke.mockResolvedValue({profile:'unverified',ok:true});
    expect(await services.command('/maximalist status')).toMatchObject({ok:false});
    const calls=broker.invoke.mock.calls.length;
    expect(await services.command('/maximalist start anything')).toMatchObject({ok:false});
    expect(broker.invoke).toHaveBeenCalledTimes(calls);
  });

  it('uses only a fixed local unauthenticated Swarm Brain health route', async () => {
    const { services, broker } = fake();
    const request=vi.fn().mockResolvedValue(Response.json({service:'echo-swarm-brain',ok:true,dependencies:{postgres:true,alpha_llm:true},activeAgents:50}));
    vi.stubGlobal('fetch',request);
    const reply=await services.command('/swarm brain');
    expect(request).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:8260/health',expect.objectContaining({method:'GET',redirect:'error'}));
    expect(reply).toMatchObject({ok:true});
    expect(JSON.stringify(reply)).not.toContain('activeAgents');
    expect(broker.invoke).not.toHaveBeenCalled();
    request.mockResolvedValue(Response.json({service:'other',ok:true}));
    expect(await services.command('/swarm brain')).toMatchObject({ok:false});
  });

  it('filters the complete tracker index before bounding either owner or model results', async () => {
    const plans=Array.from({length:251},(_,i)=>({id:'plan-'+i,name:'a'.repeat(360),builder:'alpha',private_note:'omit'}));
    plans[240].builder='FOREMAN';
    plans[250].name='b'.repeat(2500)+' Foreman';
    const {services,broker}=fake({plans,selected:{id:'plan-240',current_gate:'P13',secret:'omit'}});
    const reader=new BuildReader(services);
    const filtered=await reader.command('/tracker','plans',['foreman']);
    expect(filtered).toMatchObject({count:2,truncated:false,plans:[{id:'plan-240'},{id:'plan-250'}]});
    expect(JSON.stringify(filtered)).not.toContain('omit');
    expect(broker.invoke.mock.calls[0][0].params).toEqual({command:'panel'});
    const all=await reader.command('/tracker','plans',[]);
    expect(all).toMatchObject({count:251,truncated:true});
    expect(all?.plans).toHaveLength(20);
    const model=services.forTurn();
    const answer=await model.execute({action:'tool',tool:'echo_cli',args:{operation:'plans',query:'Foreman'}});
    expect(answer.result).toMatchObject({ok:true,evidence:{count:2,truncated:false,plans:[{id:'plan-240'},{id:'plan-250'}]}});
    const selected=await model.execute({action:'tool',tool:'echo_cli',args:{operation:'plan',query:'plan-240'}});
    expect(selected.result).toMatchObject({ok:true,evidence:{plan:{id:'plan-240',current_gate:'P13'}}});
    expect(JSON.stringify(selected.result)).not.toContain('omit');
  });

  it('retains the true count when the local model needs fewer than 20 complete plan headers',async()=>{
    const plans=Array.from({length:15},(_,i)=>({id:'exact-'+i,name:'z'.repeat(700)}));
    const {services}=fake({plans});
    const result=await services.forTurn().execute({action:'tool',tool:'echo_cli',args:{operation:'plans'}});
    const {evidence}=result.result as {evidence:{plans:{id:string}[]}};
    expect(evidence).toMatchObject({count:15,truncated:true});
    expect(evidence.plans.length).toBeGreaterThan(0);
    expect(evidence.plans.length).toBeLessThan(15);
    expect(evidence.plans.map(p=>p.id)).toEqual(plans.slice(0,evidence.plans.length).map(p=>p.id));
    expect(JSON.stringify(result.result).length).toBeLessThanOrEqual(4000);
  });

  it('labels an incomplete source instead of claiming a definitive match count',async()=>{
    for(const body of [{truncated:true},{total_plans:700},{has_more:true},{plans:[{id:'test'},'…[42 more items omitted]']}]) {
      const {services}=fake({plans:[{id:'test'}],...body});
      const result=await services.forTurn().execute({action:'tool',tool:'echo_cli',args:{operation:'plans',query:'absent'}});
      expect(result.result).toMatchObject({ok:true,evidence:{plans:[],count:0,truncated:true,partial:true}});
    }
  });

  it('accepts only pinned host operations and checked parameters', async () => {
    const { services, broker } = fake({plans:[{id:'cli', name:'CLI'}],selected:{id:'cli'}});
    expect(await services.read('echo.buildtracker.panel',{plan_id:'cli'})).toMatchObject({plans:[{id:'cli'}]});
    expect(broker.invoke.mock.calls[0][0].params).toEqual({command:'panel',plan_id:'cli'});
    for (const [id,args] of [
      ['echo.buildtracker.panel',{command:'delete'}], ['echo.buildtracker.panel',{plan_id:'../bad'}],
      ['echo.certforge.verify',{run_id:'--help'}], ['echo.certforge.status',{}],
      ['echo.forgeplugin.hephaestion.list_queue',{limit:5000}], ['echo.buildtracker.court',{grant:true}],
      ['echo.continuity.capture',{}], ['echo.fusion.maximalist.start',{}], ['echo.brain.feedback',{}],
    ] as const) await expect(services.read(id,args)).rejects.toThrow();
    expect(broker.invoke).toHaveBeenCalledTimes(1);
  });

  it('limits the model to named operations and reuses the turn budget and deduplication', async () => {
    const { services, broker } = fake({data:[{content:'match'}]});
    const tools=services.forTurn();
    const action={action:'tool',tool:'echo_services',args:{operation:'memory',query:'example'}} as const;
    await tools.execute(action);
    await tools.execute(action);
    await tools.execute({...action,args:{operation:'echo.buildtracker.panel',query:'example'}});
    await tools.execute({...action,args:{operation:'memory',query:'example',command:'other'}});
    expect(tools.used).toBe(1);
    expect(broker.invoke).toHaveBeenCalledTimes(1);
  });

  it('reports missing authority, keeps private error contents out, and never retries', async () => {
    const { services, broker } = fake();
    broker.invoke.mockRejectedValue(new Error('scope_forbidden hidden'));
    const result=await services.command('/brain example');
    expect(result).toMatchObject({ok:false});
    expect(JSON.stringify(result)).toContain('brain.read');
    expect(JSON.stringify(result)).not.toContain('hidden');
    expect(broker.invoke).toHaveBeenCalledTimes(1);
  });

  it('does not send a read after cancellation or shutdown', async () => {
    const { services, broker } = fake();
    const controller=new AbortController();
    broker.read.mockImplementation(async id=>{controller.abort();return detail(id);});
    expect(await services.command('/nexus',controller.signal)).toMatchObject({ok:false});
    services.close();
    expect(await services.command('/nexus')).toMatchObject({ok:false});
    expect(broker.invoke).not.toHaveBeenCalled();
  });
});
