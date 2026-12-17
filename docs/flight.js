import {blackout} from './blackout.js?v=f87fb5e';
import {renderer} from './flight-render.js';
import {clamp,time} from './drop-engine.js';

const $=id=>document.getElementById(id);
export function viewer(audio,inspect){
  const stage=$('flight'),canvas=$('space'),ride=blackout(canvas),draw=renderer(canvas),seek=$('vf-seek');
  const opts={scene:3,palette:0,x:0,y:0,zoom:1,free:false,calm:matchMedia('(prefers-reduced-motion: reduce)').matches};
  let auto=false,still=null,form,data,loop=null,animation,last=-1,tick=0,prior,source,pending=false;
  const contacts=new Map();
  function size(){
    if(stage.hidden)return;
    const d=Math.min(devicePixelRatio||1,1.65,1750/Math.max(1,canvas.clientWidth));
    canvas.width=Math.max(1,Math.round(canvas.clientWidth*d));
    canvas.height=Math.max(1,Math.round(canvas.clientHeight*d));
    last=-1;
  }
  new ResizeObserver(size).observe(canvas);
  function setLoop(s){
    loop=s;
    $('vf-loop').setAttribute('aria-pressed',s!==null);
  }
  function jump(t){
    setLoop(null);
    audio.currentTime=clamp(t,0,data.duration);
    if(still!==null)still=audio.currentTime;
    last=-1;
  }
  function run(){
    $('vf-error').textContent='';
    audio.play().catch(err=>{if(err.name!=='AbortError')$('vf-error').textContent='Tap Play to start audio.';});
  }
  function toggle(){if(audio.paused)run();else audio.pause();}
  function strip(t){
    const w=$('vf-wave'),ctx=w.getContext('2d'),peaks=data.wave;
    ctx.clearRect(0,0,w.width,w.height);
    for(let i=0;i<peaks.length;i++){
      const h=Math.max(2,peaks[i]*54);
      ctx.fillStyle=i/peaks.length<t/data.duration?'#e9fe70':'#9394a8';
      ctx.fillRect(i*w.width/peaks.length,30-h/2,w.width/peaks.length+.2,h);
    }
    if(loop!==null){
      ctx.fillStyle='#77f9ff55';ctx.fillRect(w.width*loop/data.duration,0,w.width*16*60/data.bpm/data.duration,60);
    }
    ctx.fillStyle='#ff7abe';
    for(const s of data.gates)ctx.fillRect(s/data.duration*w.width,0,4,60);
    ctx.fillStyle='#fff';ctx.fillRect(t/data.duration*w.width,0,4,60);
  }
  function render(now){
    if(stage.hidden || !data)return;
    animation=requestAnimationFrame(render);
    if(last>=0 && now-tick<(canvas.width<900?31:16))return;
    tick=now;
    let t=audio.currentTime;
    if(loop!==null && t>=Math.min(data.duration-.015,loop+960/data.bpm)){
      const ended=audio.ended;audio.currentTime=t=loop;
      if(ended)run();
    }
    $('vf-play').textContent=audio.paused?'Play':'Pause';
    if(last===t)return;
    if(last<0)delete stage.dataset.drawn;
    last=t;
    // Each bass entrance starts a fresh tunnel. The next four bars
    // expand into an orbit, then return to terrain before the next gate.
    if(auto){
      const prev=data.gates.filter(s=>s<=t).at(-1);
      const age=prev===undefined?-1:(t-prev)*data.bpm/60;
      opts.scene=age<0||age>=32?0:age<16?1:2;
    }
    if(opts.scene===3){
      if(still===null||!stage.dataset.drawn||stage.dataset.drawn!==String(still)){
        form=ride(data,still??t,opts);
        stage.dataset.drawn=String(still);
      }
    }else draw(data,t,opts);
    seek.value=t;
    if(stage.classList.contains('vf-clean'))return;
    strip(t);
    const beat=60/data.bpm;
    const next=data.gates.find(s=>s>=t),prev=data.gates.filter(s=>s<=t).at(-1);
    const c=data.chords.find(c=>c.startSeconds<=t&&c.endSeconds>t);
    const n=data.sections.find(s=>t>=s.startSeconds&&t<s.endSeconds);
    $('vf-time').textContent=time(t)+' / '+time(data.duration);
    $('vf-chord').textContent=c?.chord && (data.chart||c.margin>=.012)?c.chord+(data.chart?'':' ?'):'—';
    $('vf-event').textContent=prev!==undefined && t-prev<2*beat?'BASS ENTRY':next!==undefined&&next-t<beat*16?'ENTRY IN '+Math.max(1,Math.ceil((next-t)/beat-.0001))+' BEATS':'SECTION '+(n?.id||1);
    const bass=data.lab[Math.floor(t/data.step)*4]??-120;
    $('vf-detail').textContent=opts.scene===3?(still===null?form:'Held at '+time(still)):'SUB   '+Math.round(bass)+' dBFS';
  }
  const help=$('vf-help').textContent;
  function controls(){
    const black=opts.scene===3&&!auto;
    stage.classList.toggle('black',black);
    $('vf-hold').hidden=!black;
    $('vf-hold').setAttribute('aria-pressed',still!==null);
    $('vf-hold').textContent=still===null?'Hold view':'Ride';
    $('vf-help').textContent=black?'Bass draws the floor · tones form shells · attacks cut shards · diffuse highs scatter · tap to hide controls':help;
  }
  $('vf-hold').onclick=()=>{still=still===null?audio.currentTime:null;last=-1;controls()};
  function reset(){
    still=null;controls();
    opts.x=opts.y=0;opts.zoom=1;opts.free=false;
    $('vf-free').setAttribute('aria-pressed',false);last=-1;
  }
  function close(){
    if(stage.hidden)return;
    audio.pause();cancelAnimationFrame(animation);
    if(document.fullscreenElement===stage)document.exitFullscreen().catch(()=>{});
    stage.hidden=true;document.body.classList.remove('vf-lock');
    document.querySelector('main').inert=false;
    setLoop(null);contacts.clear();source?.focus({preventScroll:true});
  }
  function open(){
    if(!data||!stage.hidden)return;
    for(const el of $('vf-mode').children)el.setAttribute('aria-pressed',+el.dataset.scene===(auto?-1:opts.scene));
    still=opts.calm&&opts.scene===3?audio.currentTime:null;
    controls();
    source=document.activeElement;
    document.querySelector('main').inert=true;
    document.body.classList.add('vf-lock');stage.hidden=false;
    stage.classList.remove('vf-clean');
    $('vf-play').focus();size();render(0);
    run();
  }
  function change(direction){
    const list=data.gates,t=audio.currentTime;
    const s=direction>0?list.find(s=>s>t+3*60/data.bpm+.1)??list[0]:list.filter(s=>s<t-3*60/data.bpm-.1).at(-1)??list.at(-1);
    if(s!==undefined)jump(s-3*60/data.bpm);
  }
  $('vf-open').onclick=open;
  $('vf-prev').onclick=()=>change(-1);
  $('vf-next').onclick=()=>change(1);
  $('vf-loop').onclick=()=>{
    const t=audio.currentTime,beat=60/data.bpm;
    setLoop(loop!==null?null:Math.max(0,Math.min(t, data.duration-16*beat)));
    if(loop!==null){audio.currentTime=loop;run();}
    last=-1;
  };
  $('vf-inspect').onclick=()=>{
    const t=still??audio.currentTime;close();inspect(t);
  };
  $('vf-play').onclick=toggle;
  $('vf-close').onclick=close;
  $('vf-reset').onclick=reset;
  $('vf-expand').hidden=!stage.requestFullscreen||!document.fullscreenEnabled;
  $('vf-expand').onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();else await stage.requestFullscreen();
    }catch{$('vf-error').textContent='Full screen is unavailable here.';}
  };
  document.addEventListener('fullscreenchange',()=>{$('vf-expand').textContent=document.fullscreenElement?'Exit full screen':'Full screen';size();});
  $('vf-free').onclick=()=>{opts.free=!opts.free;$('vf-free').setAttribute('aria-pressed',opts.free);last=-1;};
  $('vf-palette').onclick=()=>{opts.palette++;last=-1;};
  $('vf-mode').onclick=e=>{
    if(e.target.dataset.scene===undefined)return;
    auto=+e.target.dataset.scene<0;
    if(!auto)opts.scene=+e.target.dataset.scene;
    reset();
    for(const el of $('vf-mode').children)el.setAttribute('aria-pressed',el===e.target);
  };
  seek.oninput=()=>jump(+seek.value);
  function gap(){
    const [a,b]=contacts.values();
    return b?Math.hypot(a.x-b.x,a.y-b.y):0;
  }
  canvas.onpointerdown=e=>{
    canvas.setPointerCapture(e.pointerId);
    contacts.set(e.pointerId,{x:e.clientX,y:e.clientY});
    pending=contacts.size===1;
    prior=gap();
  };
  canvas.onpointermove=e=>{
    const p=contacts.get(e.pointerId);if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    if(pending && Math.abs(dx)+Math.abs(dy)<4)return;
    pending=false;
    p.x=e.clientX;p.y=e.clientY;
    if(contacts.size>1){
      const g=gap();opts.zoom=clamp(opts.zoom*g/(prior||1),.48,1.65);prior=g;
    }else{
      opts.x=clamp(opts.x-dx/canvas.clientWidth*.8,-.55,.55);
      opts.y=clamp(opts.y+dy/canvas.clientHeight*.7,-.38,.38);
    }
    last=-1;
  };
  canvas.onpointerup=e=>{
    if(pending)stage.classList.toggle('vf-clean');
    contacts.delete(e.pointerId);pending=false;last=-1;
  };
  canvas.onpointercancel=e=>{contacts.delete(e.pointerId);pending=false;};
  canvas.onwheel=e=>{e.preventDefault();opts.zoom=clamp(opts.zoom*Math.exp(-e.deltaY*.001),.48,1.65);last=-1;};
  document.addEventListener('keydown',e=>{
    if(stage.hidden)return;
    if(e.key==='Escape')close();
    else if(e.code==='Space'&&e.target.tagName!=='BUTTON'){e.preventDefault();toggle();}
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
      e.preventDefault();jump(audio.currentTime+(e.key==='ArrowLeft'?-1:1)*60/data.bpm);
    }
  });
  return {
    reset(){close();data=null;},
    open,
    set(ix,map,bpm,gates,chart){
      const r=ix.r;
      data={duration:r.durationSeconds,wave:r.waveform,step:map.step,lab:map.lab,volume:map.volume,
        bpm,gates:gates.map(x=>x.s).sort((a,b)=>a-b),chords:chart.length?chart:r.tonal.chords,chart:!!chart.length,sections:r.sections};
      $('vf-name').textContent=r.fileName;
      $('vf-tempo').textContent=bpm+' BPM';
      $('vf-prev').disabled=$('vf-next').disabled=!gates.length;
      seek.max=data.duration;
    }
  };
}
