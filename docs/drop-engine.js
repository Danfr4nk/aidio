import {KICK, UNKNOWN} from './element-timeline.js';
import {parseChord, parsePitch, roman} from './music-layers.js';

export const names = 'C C♯ D E♭ E F F♯ G A♭ A B♭ B'.split(' ');
export const clamp = (x,a,b) => Math.max(a,Math.min(x,b));
const mean = a => a.reduce((x,y)=>x+y,0) / (a.length || 1);
const db = v => 10*Math.log10(Math.max(v,1e-12));
const pow = d => 10**(d/10);
const round = x => +x.toFixed(3);
export const seq = (n,f) => Array.from({length:n},(_,i)=>f(i));
export const time = x => {
  const cs = Math.round(x*100);
  return Math.floor(cs/6000)+':'+String(Math.floor(cs/100)%60).padStart(2,'0')+'.'+String(cs%100).padStart(2,'0');
};

// Refine a near-period using the phase of positive spectral accents, separately
// from the studio's original tempo ranking. Do not resolve half-time by fiat.
export function refine(r){
  const raw=r.musicalTime.bpm;
  if (!raw || r.durationSeconds<16) return raw;
  const points=r.rhythm.onsets;
  const sum=points.length;
  if(sum<24) return raw;
  let best=0,bpm=raw;
  for(let i=-60;i<=60;i++){
    const trial=Math.round(raw*10)/10+i*.02;
    let x=0,y=0;
    for(let k=0;k<points.length;k++){
      const a=points[k]*trial*Math.PI/15;
      x+=Math.cos(a); y+=Math.sin(a);
    }
    const strength=Math.hypot(x,y)/sum;
    if(strength>best){best=strength;bpm=trial;}
  }
  return best>.18 ? +bpm.toFixed(2) : raw;
}

export function indexMix(r,map){
  const {lab,step}=map, n=lab.length/4;
  const prefix=seq(5,k=>{
    const a=new Float64Array(n+1);
    for(let i=0;i<n;i++) a[i+1]=a[i]+pow(k===4?r.frames[i].rmsDbfs:lab[4*i+k]);
    return a;
  });
  function levels(start,end){
    const lo=clamp(Math.round(start/step),0,n-1);
    const hi=clamp(Math.round(end/step),lo+1,n);
    return prefix.map(a=>round(db((a[hi]-a[lo])/(hi-lo))));
  }
  function at(t,k){
    const f=clamp(t/step,0,n-1),i=Math.floor(f);
    return lab[4*i+k]+(f-i)*(lab[4*Math.min(n-1,i+1)+k]-lab[4*i+k]);
  }
  return {r,levels,at};
}

export function entries(ix,bpm){
  const {r,levels}=ix,beat=60/bpm;
  const candidates=[];
  for(const s of r.rhythm.onsets){
    if(s<beat || s+beat*2>r.durationSeconds) continue;
    const pre=levels(s-beat*4,s-.04),after=levels(s,s+beat*2),hit=levels(s,s+.18);
    const jump=after[0]-Math.max(-54,pre[0]), lift=after[4]-Math.max(-55,pre[4]);
    if(after[0]<-38 || hit[0]<-35 || jump<4 || lift< -5) continue;
    const score=Math.min(jump,30)+.7*lift+.65*after[0]+.3*hit[0];
    candidates.push({s,score,jump});
  }
  const top=[];
  for(const row of candidates.sort((a,b)=>b.score-a.score)){
    if(!top.some(x=>Math.abs(x.s-row.s)<beat*12)) top.push(row);
    if(top.length===8) break;
  }
  return top;
}

function correlation(a,b){
  const x=mean(a), y=mean(b);
  let aa=0,bb=0,ab=0;
  for(let i=0;i<a.length;i++){
    const u=a[i]-x,v=b[i]-y;
    aa+=u*u;bb+=v*v;ab+=u*v;
  }
  return aa*bb>1e-9?ab/Math.sqrt(aa*bb):0;
}

// Remove the mean two-beat pattern so a common kick / snare pulse alone
// cannot account for all the similarity.
export function motion(ix,s,beat,k){
  const v=seq(256,i=>Math.max(-64,ix.at(s+i*beat/32,k)));
  const template=seq(64,i=>mean([v[i],v[i+64],v[i+128],v[i+192]]));
  return v.map((a,i)=>a-template[i%64]);
}
export function relatives(ix,start,beat,k){
  const length=8*beat, duration=ix.r.durationSeconds;
  if(start+length>duration) return null;
  const a=motion(ix,start,beat,k);
  const strength=v=>Math.sqrt(mean(v.map(x=>x*x)));
  if(strength(a)<.75) return null;
  let best=null;
  for(let j=-Math.floor(start/length);j<=Math.floor((duration-start)/length);j++){
    if(!j) continue;
    const s=start+j*length,b=motion(ix,s,beat,k);
    if(strength(b)<.75) continue;
    const score=correlation(a,b);
    if(score>.35 && (!best || score>best.score)) best={s:round(s),score:round(score)};
  }
  return best;
}

export function inspect(ix,start,bpm,chart=[],key='',bars=8){
  const {r,levels,at}=ix,beat=60/bpm, end=Math.min(r.durationSeconds,start+beat*4*bars);
  const total=Math.max(1,Math.ceil((end-start)/beat-1e-6));
  const chords=chart.length?chart:r.tonal.chords;
  const tonic=parsePitch((key||r.keyEstimate.candidate||'').split(' ')[0]);
  const hits=r.elementMeasurements.hits.filter(h=>h.seconds>=start-.035 && h.seconds<end);
  const beats=seq(total,i=>{
    const s=start+i*beat,e=Math.min(end,s+beat);
    const rows=chords.filter(c=>c.startSeconds<e && c.endSeconds>s && c.chord &&
      (chart.length || (c.margin>=.012 && c.endSeconds-c.startSeconds>=.45)));
    const span=c=>Math.min(e,c.endSeconds)-Math.max(s,c.startSeconds);
    const c=rows.sort((a,b)=>span(b)-span(a))[0];
    const label=c && span(c)>=(e-s)*.45?c.chord:null;
    const parsed=parseChord(label);
    const attacks=hits.filter(h=>h.seconds>=s-.035 && h.seconds<e-.035)
      .map(h=>({ms:Math.round((h.seconds-s)*1000),sounds:h.candidates}));
    // Look for an early low-frequency pulse against the local trough. A
    // broadband onset classifier often misses this under claps or sustained sub.
    if(e-s>.17){
      const floor=Math.min(at(s-.02,0),at(s,0),at(s+.01,0));
      const early=Math.max(at(s+.03,0),at(s+.05,0),at(s+.07,0));
      const tail=Math.min(at(s+.085,0),at(s+.10,0),at(s+.16,0));
      if(early>-35 && early-floor>=4 && early-tail>=1.8 && !attacks.some(h=>h.ms<90 && h.sounds.includes(KICK))){
        const h=attacks.find(x=>x.ms<=45);
        if(h){
          h.sounds=[...h.sounds.filter(x=>x!==UNKNOWN),KICK];h.lowPulse=true;
        }else attacks.unshift({ms:0,sounds:[KICK],lowPulse:true});
      }
    }
    return {s:round(s),e:round(e),db:levels(s,e),attacks,
      chord:label,degree:parsed && tonic!==null?roman(parsed,tonic):null};
  });
  const pre=start>=beat?levels(Math.max(0,start-beat*4),start-.04):null;
  const post=levels(start,Math.min(end,start+4*beat));
  const delta=pre && post.map((x,i)=>round(x-pre[i]));
  const attack=levels(start,Math.min(end,start+.13));
  const tail=levels(Math.min(end-.01,start+.14),Math.min(end,start+beat));
  const cells=seq(Math.ceil((end-start)*4/beat-1e-6),i=>levels(start+i*beat/4,Math.min(end,start+(i+1)*beat/4)));
  const art=seq(Math.ceil((end-start)/.02),i=>{
    const t=start+i*.02, sub=at(t,0),body=at(t,1);
    return {sub,body,tilt:Math.max(-60,body)-Math.max(-60,sub)};
  });
  const cycles=[],meanTilt=mean(art.map(x=>x.tilt));
  for(const div of [.25,1/3,.5,2/3,1,1.5,2]){
    const dt=Math.round(beat*div/.02),v=art.map(x=>x.tilt);
    if(v.length<4*dt || dt<4 || post[0]<-50 || post[1]<-50) continue;
    const a=v.slice(dt),b=v.slice(0,-dt);
    if(Math.sqrt(mean(v.map(x=>(x-meanTilt)**2)))<2) break;
    cycles.push({beats:div,score:round(correlation(a,b))});
  }
  const cycle=cycles.sort((a,b)=>b.score-a.score)[0];
  return {start,end:round(end),bpm,beat,pre,post,delta,attack,tail,beats,cells,
    periodicity:cycle?.score>=.48?cycle:null};
}

