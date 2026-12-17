import {clamp,seq,time} from './drop-engine.js';

const mean=v=>v.reduce((a,b)=>a+b,0)/(v.length||1);
const rms=v=>Math.sqrt(mean(v.map(x=>x*x)));
const spread=v=>{const m=mean(v);return rms(v.map(x=>x-m))};
function similarity(a,b){
  if(a.length!==b.length||!a.length)return 0;
  const x=mean(a),y=mean(b),scale=spread(a)*spread(b);
  return scale<.2?0:mean(a.map((v,i)=>(v-x)*(b[i]-y)))/scale;
}
function removePulse(v){
  const avg=seq(64,i=>mean([v[i],v[i+64],v[i+128],v[i+192]]));
  return v.map((x,i)=>x-avg[i%64]);
}
export function phrase(ix,a,bar){
  const beat=a.beat,s=a.start+bar*beat*4,span=Math.min(8*beat,ix.r.durationSeconds-s);
  const count=clamp(Math.round(span*32/beat),1,256);
  const d=ix.levels(s,s+span);
  const points=seq(count,i=>{
    const t=s+i*beat/32;
    const [,low,high,,all]=ix.levels(t,Math.min(s+span,t+beat/32+.018));
    return {tilt:Math.max(-65,high)-Math.max(-65,low),high,all};
  });
  const valid=points.filter(p=>p.all>Math.max(-64,d[4]-26)&&p.high>-68);
  const center=mean(valid.map(p=>p.tilt));
  const smooth=key=>points.map((p,i)=>mean(points.slice(Math.max(0,i-2),i+3).map(x=>
    key==='tilt'?(x.all<Math.max(-64,d[4]-26)||x.high< -68?center:clamp(x.tilt,center-17,center+17)):Math.max(-65,x.high))));
  const tilt=smooth('tilt'),high=smooth('high'),active=valid.length>count*.12&&d[4]>-59;
  const cc=tilt.map(x=>clamp(Math.round(64+5*(x-center)),0,127));
  const full=span>=8*beat-.001&&count===256;
  const peaks=[];
  for(let i=1;i<count-1;i++){
    if(tilt[i]>=tilt[i-1]&&tilt[i]>tilt[i+1]&&tilt[i]>center+2&&high[i]>d[2]-6){
      let l=i,r=i;
      while(l>0&&tilt[l-1]>center+1)l--;
      while(r<count-1&&tilt[r+1]>center+1)r++;
      peaks.push({i,width:(r-l+1)/32,weight:tilt[i]-center+Math.max(-2,high[i]-d[2])*.35});
    }
  }
  // Prioritize gestures that stand out against a regular two-beat pulse.
  if(full){
    const a=removePulse(tilt),b=removePulse(high);
    for(const p of peaks)p.weight+=.85*a[p.i]+.55*b[p.i];
  }
  const strong=[];
  for(const p of peaks.sort((x,y)=>y.weight-x.weight)){
    if(strong.every(q=>Math.abs(q.i-p.i)>=12))strong.push(p);
    if(strong.length===3)break;
  }
  const peak=strong[0],dynamic=active&&spread(tilt)>1.35&&!!peak;
  const dt=peak?peak.i/32:0,offset=dt-Math.round(dt);
  const place=Math.abs(offset)<.09?'on the pulse':Math.abs(offset)>.4?'halfway between beats':offset<0?'just ahead of the next beat':'just after the beat';
  const width=peak?Math.round(peak.width*beat*1000):0;
  const chords=a.beats.slice(bar*4,bar*4+Math.ceil(span/beat)).map(b=>b.chord).filter((x,i,v)=>x&&x!==v[i-1]);
  const title=!active?'Quiet mids':!dynamic?'Even tone':peak.width>.78?'Long swell':strong.length>1?'Short replies':'Bright accent';
  const tip=!active?'The middle of the mix is faint. Move to a louder part to trace its tone.':!dynamic?'There’s little clear movement in the balance here. Listen for note changes and rests instead.':
    'At '+time(s+dt*beat)+' the sound brightens '+place+'. The bright stretch lasts about '+width+' ms. '+(peak.width>.78?'Listen for a vowel opening slowly over the low part.':'Try saying “ya” with the accent. Does the low note change with it?');
  const recipe=!dynamic?'Hold a steady tone and change just the notes. Listen for what still makes this part recognizable.':
    'In Bitwig, hold one saw note. Draw a low-pass cutoff sweep from about 350 Hz to 2 kHz and back over '+width+' ms. Put its peak '+dt.toFixed(2)+' beats from the start of the clip. '+(strong.length>1?'Copy the sweep to the other marked peaks. ':'')+'Try moving it an eighth note later.';
  return {s,span,bar,full,active,dynamic,title,tip,recipe,cc,center,tilt,high,d,chords,
    peaks:dynamic?strong.map(x=>x.i).sort((a,b)=>a-b):[],
    balance:full?removePulse(tilt):[],accent:full?removePulse(high):[]};
}
export function hook(ix,a){
  const cuts=seq(Math.ceil(a.beats.length/8),j=>phrase(ix,a,j*2));
  let best;
  for(const [i,x] of cuts.entries()){
    if(!x.full||!x.active)continue;
    for(let j=0;j<i;j++){
      const y=cuts[j];
      if(!y.active||!y.full)continue;
      const balance=similarity(x.balance,y.balance),accent=similarity(x.accent,y.accent);
      const score=(balance+accent)/2;
      if(score>.48&&balance>.32&&accent>.32&&(!best||score>best.score+.025))best={i,j,score,balance,accent};
    }
  }
  const first=cuts[0],end=cuts.at(-1);
  let story;
  if(best){
    const x=cuts[best.j],y=cuts[best.i];
    const same=x.chords.length&&y.chords.length&&x.chords.join()===y.chords.join();
    story='Listen for the shape of bars '+(x.bar+1)+'–'+(x.bar+2)+' returning in '+(y.bar+1)+'–'+(y.bar+2)+'. '+(same?'The chord labels repeat too. Try humming the changes, then imitate only the bright accents.':x.chords.length&&y.chords.length?'The chord labels differ. A familiar pattern of accents may tie those changes together.':'Try anticipating the next bright accent before it arrives.');
  }else if(cuts.length===1)story='Only one phrase fits here. Move the start earlier to compare more of the hook.';
  else {
    const v=cuts.filter(x=>x.active);
    const light=v.slice().sort((x,y)=>y.center-x.center)[0],dark=v.slice().sort((x,y)=>x.center-y.center)[0];
    const bass=end.d[0]-first.d[0];
    story=!v.length?'Too little midrange to track a clear hook. Try a different entrance.':
    light.center-dark.center>3?'Compare the darker sound at '+time(dark.s)+' with the brighter one at '+time(light.s)+'. Does the brighter part feel like an answer?':
    Math.abs(bass)>5?'From the opening to the last phrase the bass '+(bass>0?'gains weight':'backs off')+'. Listen for what the upper sound does with that change.':
    'No clear two-bar return stands out. Compare the first and last phrases. Can you predict the ending from the way the first one starts?';
  }
  for(const [i,q] of cuts.entries()){
    if(!q.active||!q.full)continue;
    const found=cuts.slice(0,i).find(x=>x.active&&x.full&&similarity(q.balance,x.balance)>.48&&similarity(q.accent,x.accent)>.48);
    if(found)q.title='Like '+(found.bar+1)+'–'+(found.bar+2);
    else if(!i)q.title='Opening';
    else if(cuts[i-1].active){
      const delta=q.center-cuts[i-1].center;
      q.title=delta>2?'Brighter':delta< -2?'Darker':i===cuts.length-1?'Ending':'New shape';
    }
  }
  if(best)cuts[best.i].title='Like '+(best.j*2+1)+'–'+(best.j*2+2);
  for(const [i,q] of cuts.entries()){
    if(!q.dynamic)continue;
    const index=q.peaks.length?Math.floor(q.peaks[0]/32):0;
    const chord=a.beats[q.bar*4+index]?.chord;
    const prev=cuts[i-1],bass=prev?q.d[0]-prev.d[0]:0;
    const detail=q.title.startsWith('Like')?'Listen to the earlier pair first. Can you place the accents before they arrive again?':
      bass>4?'The bass gets heavier here. Does the brighter sound still cut through?':
      bass< -4?'The bass pulls back here. Listen for the upper part filling that space.':
      chord&&q.chords.length>1?'The first marked accent sits over '+chord+'. Listen across the chord change. Does the same sound carry through?':
      q.peaks.length>1?'The first two marked peaks are '+((q.peaks[1]-q.peaks[0])/32).toFixed(2)+' beats apart. Try tapping just that spacing.':
      'Listen for the change of tone inside the note.';
    q.tip=q.tip.replace('Try saying “ya” with the accent. Does the low note change with it?',detail);
  }
  return {cuts,best,story};
}

// Reduce only positive brightness excursions, using a centered moving-average
// crossover so the low component has no relative delay. Match RMS for A/B.
export function soften(input,rate,p,beat){
  const n=input.length,r=Math.max(1,Math.round(rate/2200)),out=new Float32Array(n);
  let sum=0,before=0,after=0,top=0;
  for(let j=0;j<Math.min(r,n);j++)sum+=input[j];
  for(let i=0;i<n;i++){
    if(i+r<n)sum+=input[i+r];
    if(i>r)sum-=input[i-r-1];
    const x=input[i],lo=sum/(Math.min(n-1,i+r)-Math.max(0,i-r)+1);
    const pos=Math.min(p.tilt.length-1,i*32/(rate*beat)),k=Math.floor(pos);
    const v=p.tilt[k]+((p.tilt[k+1]??p.tilt[k])-p.tilt[k])*(pos-k);
    const y=lo+(x-lo)*10**(-clamp((v-p.center)*1.6,0,16)/20);
    before+=x*x;after+=y*y;top=Math.max(top,Math.abs(y));out[i]=y;
  }
  const gain=Math.min(1.5,.995/(top||1),Math.sqrt(before/(after||1)));
  return out.map(x=>x*gain);
}
