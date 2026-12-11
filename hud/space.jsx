import React,{useLayoutEffect,useRef,useMemo,useState} from 'react';
import {Canvas,useFrame} from '@react-three/fiber';
import {Bloom,DepthOfField,EffectComposer} from '@react-three/postprocessing';
import {Color,Object3D} from 'three';

function Nodes({points,shape,pick,hover}){
 const ref=useRef();
 useLayoutEffect(()=>{
  const mesh=ref.current,obj=new Object3D();
  points.forEach((p,i)=>{
   obj.position.set(p.x,p.y,0);obj.scale.setScalar(p.size);obj.rotation.z=Math.PI/4;obj.updateMatrix();
   mesh.setMatrixAt(i,obj.matrix);mesh.setColorAt(i,new Color(p.color).multiplyScalar(p.dim?.25:1.6));
  });
  mesh.instanceMatrix.needsUpdate=true;
  if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;
  mesh.computeBoundingSphere();
 },[points]);
 return <instancedMesh args={[undefined,undefined,points.length]} ref={ref}
  onPointerOver={e=>hover(points[e.instanceId])} onPointerOut={()=>hover(null)} onClick={e=>pick(points[e.instanceId].id)}>
  {shape==='cli'?<boxGeometry args={[1.55,1.55,1]}/>:shape==='judge'?<octahedronGeometry/>:<sphereGeometry args={[1,16,12]}/>}
  <meshBasicMaterial toneMapped={false}/>
 </instancedMesh>;
}
function Pulses({points,calls,time,animate}){
 const ref=useRef(),obj=useMemo(()=>new Object3D(),[]);
 const pulses=useMemo(()=>calls.map((c,i)=>({c,p:points.find(p=>p.id===c.seat_id),i})).filter(x=>x.p),[points,calls]);
 useFrame(({clock})=>{
  const m=ref.current;let n=0;
  for(const {p,c,i} of pulses){
   const age=time-(c.completed_at||c.started_at);
   if(c.completed_at&&age>1.6)continue;
   const t=c.completed_at?Math.max(0,age/1.6):animate?(clock.elapsedTime*.68+i*.19)%1:.32;
   obj.position.set(p.x*(1-t),p.y*(1-t),.1);obj.scale.setScalar(c.status==='failed'?.12:.055);obj.updateMatrix();
   m.setMatrixAt(n,obj.matrix);m.setColorAt(n++,new Color(c.status==='failed'?'#ff234c':({decompose:'#e5bb71',independent:'#66ebff',critique:'#ffba68',retask:'#d592ff',trinity:'#f5efab',verify:'#5dfec4'})[c.phase]||'#ffffff').multiplyScalar(3));
  }
  m.count=n;m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;
 });
 return <instancedMesh ref={ref} frustumCulled={false} args={[undefined,undefined,Math.max(1,calls.length)]}><sphereGeometry args={[1,8,8]}/><meshBasicMaterial/></instancedMesh>;
}
export default function Space(props){
 const active=props.calls.some(c=>!c.completed_at||props.time-c.completed_at<1.6);
 const [low,light]=useState(false);
 return <Canvas frameloop={active?'always':'demand'} orthographic camera={{position:[0,0,10],zoom:50}} dpr={low?.8:[1,1.5]} gl={{alpha:true,antialias:false}} onCreated={({gl})=>{
  gl.domElement.addEventListener('webglcontextlost',props.fallback,{once:true});
  const ctx=gl.getContext(),info=ctx.getExtension('WEBGL_debug_renderer_info');
  if(info&&/swiftshader|llvmpipe|software/i.test(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)))light(true);
 }}>
  <Scene {...props} low={low}/>
 </Canvas>;
}
function Scene(props){
 const ref=useRef();
 useFrame(({size})=>ref.current.scale.setScalar(Math.min(size.width,size.height)/400));
 return <><group ref={ref}>
  {[.72,1.85,2.7,3.56].map(r=><mesh key={r}><ringGeometry args={[r-.007,r+.007,160]}/><meshBasicMaterial color="#335271"/></mesh>)}
  {['seat','cli','judge'].map(shape=><Nodes key={shape} {...props} points={props.points.filter(p=>p.shape===shape)} shape={shape}/>)}
  <Pulses {...props}/>
 </group>{!props.low&&<EffectComposer multisampling={0}><DepthOfField focusDistance={.01} focalLength={.04} bokehScale={.3} height={300}/><Bloom intensity={1.3} luminanceThreshold={.45} mipmapBlur/></EffectComposer>}</>;
}
