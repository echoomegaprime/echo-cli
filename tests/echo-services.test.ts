import { afterEach, describe, expect, it, vi } from 'vitest';
import { TerminalDesk } from '../src/code/terminal.js';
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

  it('marks clipped SDK records, arrays, counters and selected plans as partial without fake rows',async()=>{
    const nodes=Array.from({length:43},(_,i)=>({name:'n'+i}));
    const {services,broker}=fake({ok:true,count:43,nodes});
    const nexus=await services.command('/nexus');
    expect(nexus).toMatchObject({ok:true,truncated:true,data:{count:43,truncated:true}});
    expect((nexus?.data as {nodes: unknown[]}).nodes).toHaveLength(40);
    const model=await services.forTurn().execute({action:'tool',tool:'echo_cli',args:{operation:'nexus'}});
    expect(model.result).toMatchObject({evidence:{truncated:true}});
    broker.invoke.mockResolvedValue({truncated:false,items:Array.from({length:204},(_,i)=>i)});
    const big=await services.read('echo.buildtracker.court',{}) as {items:unknown[]};
    expect(big).toMatchObject({truncated:true});
    expect(big.items).toHaveLength(200);
    broker.invoke.mockResolvedValue({nested:Object.fromEntries(Array.from({length:81},(_,i)=>['x'+i,i]))});
    expect(await services.read('echo.buildtracker.court',{})).toMatchObject({truncated:true});
    broker.invoke.mockResolvedValue({plans:[],selected:{id:'p',current_gate:'P13',deps:Array(201).fill('dependency')}});
    expect(await new BuildReader(services).command('/tracker','plan',['p'])).toMatchObject({truncated:true,plan:{id:'p'}});
    broker.invoke.mockResolvedValue({ok:true,nodes:nodes.slice(0,40),count:40});
    expect(await services.command('/nexus')).not.toHaveProperty('truncated');
  });

  const health={ok:true,phase:'swarm-brain-v2',live_lanes:3,sovereign_key_loaded:true};
  function swarmFixture() {
    const {broker,services}=fake(health);
    broker.read.mockImplementation(async id=>id!=='echo.swarm.ask'?detail(id):{
      ...detail(id),capability:{...detail(id).capability,tier:1,required_scope:'swarm.write'},
    });
    const crew={list:vi.fn(),stop:vi.fn(),start:vi.fn(),status:vi.fn(),close:vi.fn(),probe:vi.fn(),output:vi.fn()};
    const desk=new TerminalDesk(crew,services,{command:vi.fn(),close:vi.fn()});
    return {broker,services,desk};
  }
  it('checks real Swarm Brain identity through the read-only SDK and filters internal fields',async()=>{
    const {services,broker}=swarmFixture();
    const result=await services.command('/swarm brain');
    expect(result).toMatchObject({ok:true,source:'echo.swarm.brain_health',data:{phase:health.phase,live_lanes:3}});
    expect(JSON.stringify(result)).not.toContain('sovereign');
    await expect(services.read('echo.swarm.ask',{question:'no'})).rejects.toThrow();
    broker.invoke.mockResolvedValue({...health,phase:'other'});
    expect(await services.command('/swarm brain')).toMatchObject({ok:false});
  });
  it('never dispatches advice from a script, without approval, or without two live lanes',async()=>{
    const {broker,desk}=swarmFixture(), approve=vi.fn().mockResolvedValue(false);
    expect(await desk.route('/adviserswarm Check',undefined,true,approve)).toMatchObject({ok:false});
    expect(await desk.route('/adviserswarm Check')).toMatchObject({ok:false});
    expect(broker.invoke).not.toHaveBeenCalled();
    expect(await desk.route('/adviserswarm Check',undefined,false,approve)).toMatchObject({ok:false});
    expect(approve).toHaveBeenCalledWith(expect.stringMatching(/external.*charges.*store/));
    broker.invoke.mockResolvedValue({...health,live_lanes:1});
    expect(await desk.route('/adviserswarm Check',undefined,false,approve)).toMatchObject({ok:false});
    expect(approve).toHaveBeenCalledOnce();
    expect(broker.invoke.mock.calls.map(([request])=>request.capability)).toEqual(Array(2).fill('echo.swarm.brain_health'));
    expect(JSON.stringify(broker.invoke.mock.calls)).not.toContain('Check');
  });
  it('never sends a question after an interrupted permission prompt',async()=>{
    const {desk,broker}=swarmFixture(), controller=new AbortController();
    const result=await desk.route('/adviserswarm private question',controller.signal,false,async()=>{
      controller.abort();
      return true;
    });
    expect(result).toMatchObject({ok:false});
    expect(broker.invoke).toHaveBeenCalledOnce();
    expect(JSON.stringify(broker.invoke.mock.calls)).not.toContain('private question');
  });

  it('rechecks the pinned tier and scope after approval and cancels before a write',async()=>{
    const {broker,desk}=swarmFixture();
    const submit=()=>desk.route('/adviserswarm Check',undefined,false,async()=>{
      broker.read.mockResolvedValue(detail('echo.swarm.ask'));
      return true;
    });
    expect(await submit()).toMatchObject({ok:false});
    expect(broker.invoke).toHaveBeenCalledOnce();
  });
  it('invokes the explicitly approved SDK command once, strips raw output and never retries an uncertain result',async()=>{
    const {broker,desk}=swarmFixture();
    const approve=vi.fn().mockResolvedValue(true);
    broker.invoke.mockResolvedValueOnce(health).mockResolvedValueOnce({
      ok:true,run_id:'abc',mode:'ask',final_answer:'good',raw:'internal',
    }).mockResolvedValueOnce(health).mockRejectedValueOnce(new Error('lost transport'));
    const submit=()=>desk.route('/adviserswarm Check',undefined,false,approve);
    const result=await submit();
    expect(result).toMatchObject({ok:true,output:'good',source:'echo.swarm.ask'});
    expect(JSON.stringify(result)).not.toContain('internal');
    expect(broker.invoke.mock.calls[1][0]).toMatchObject({capability:'echo.swarm.ask',idempotency_key:expect.any(String),
      params:{command:'ask',question:'Check',depth:'fast',budget_sec:25,max_lanes:3,mode:'ask',debate:false}});
    expect(await submit()).toMatchObject({ok:false,reason:expect.stringMatching(/unconfirmed/)});
    expect(broker.invoke).toHaveBeenCalledTimes(4);
    expect(approve).toHaveBeenCalledTimes(2);
  });


  it('conceals all denied SDK payloads and refuses model attempts to submit a swarm question',async()=>{
    const {broker,services,desk}=swarmFixture(), approve=vi.fn().mockResolvedValue(true);
    const receipt={ok:false,verdict:'denied',error:'forbidden private trace',audit_id:'private receipt',
      final_answer:'private answer',mode:'ask',run_id:'private run'};
    const denied={ok:false,error:JSON.stringify({error:'scope_forbidden',required:'swarm.read',granted:['private grant list']})};
    broker.invoke.mockResolvedValueOnce(denied).mockResolvedValueOnce(health).mockResolvedValueOnce(receipt);
    for(let n=0;n<2;n++) {
      const result=await desk.route('/adviserswarm Check',undefined,false,approve);
      expect(result).toMatchObject({ok:false});
      expect(JSON.stringify(result)).not.toContain('private');
    }
    const model=services.forTurn();
    for(const tool of ['echo_services','echo_cli']) {
      const attempt=await model.execute({action:'tool',tool,args:{operation:'echo.swarm.ask',query:'Check'}});
      expect(attempt.result).toMatchObject({ok:false});
    }
    expect(broker.invoke).toHaveBeenCalledTimes(3);
    expect(approve).toHaveBeenCalledOnce();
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
