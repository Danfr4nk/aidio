import {clamp,seq,motion} from './drop-engine.js';

const tau=2*Math.PI;
export const hz=m=>440*2**((m-69)/12);
const rate=44100;
export function wav(data,sr=rate){
  const raw=new ArrayBuffer(44+data.length*2),v=new DataView(raw);
  function write(at,s){for(let i=0;i<s.length;i++)v.setUint8(at+i,s.charCodeAt(i));}
  write(0,'RIFF'); v.setUint32(4,raw.byteLength-8,true); write(8,'WAVEfmt '); write(36,'data');
  for(const [i,n] of [[16,16],[24,sr],[28,sr*2],[40,data.length*2]]) v.setUint32(i,n,true);
  for(const [i,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(i,n,true);
  data.forEach((x,i)=>v.setInt16(44+i*2,Math.round(clamp(x,-1,1)*32767),true));
  return new Blob([raw],{type:'audio/wav'});
}

// Original phase-aligned single cycles. Only harmonics of the same fundamental.
export function table(kind){
  const data=new Float32Array(2048*16);
  for(let f=0;f<16;f++){
    const depth=f/15;
    const wave=data.subarray(f*2048,(f+1)*2048);
    for(let i=0;i<2048;i++){
      const p=tau*i/2048;
      let x=Math.sin(p);
      if(kind==='fold') x=Math.sin(p+depth*2.8*Math.sin(2*p));
      else for(let k=2;k<=28;k++){
        if(kind==='hollow' && k%2===0) continue;
        x+=Math.sin(k*p)*(depth**(1+k/9))/(k**.82);
      }
      wave[i]=x;
    }
    const peak=Math.max(...wave.map(Math.abs));
    for(let i=0;i<2048;i++) wave[i]/=peak;
  }
  return data;
}

export function curve(ix,s,beat,k){
  const v=motion(ix,s,beat,k);
  return v.map(x=>clamp(Math.round(64+8*x),0,127));
}
export function synth(data,cc,beat,pitch){
  const out=new Float32Array(Math.round(8*beat*rate)),freq=hz(pitch);
  let power=0;
  for(let i=0;i<out.length;i++){
    const t=i/rate, pos=t*32/beat, m=Math.floor(pos);
    const index=((cc[m]??cc.at(-1))*(1-(pos-m))+(cc[m+1]??cc.at(-1))*(pos-m))*15/127;
    const f=Math.min(14,Math.floor(index)),a=index-f;
    const bin=Math.floor((t*freq%1)*2048);
    const val=data[f*2048+bin]*(1-a)+data[(f+1)*2048+bin]*a;
    out[i]=val*Math.min(1,t/.008,(out.length-i)/rate/.016);
    power+=out[i]**2;
  }
  const gain=.13/Math.sqrt(power/out.length);
  return out.map(x=>gain*x);
}

export function midi(cc,bpm,pitch){
  // 480 PPQN, 32 CC points per beat. Single track with tempo meta event.
  const us=Math.round(60000000/bpm);
  const body=[0,255,81,3,(us>>16)&255,(us>>8)&255,us&255];
  cc.forEach((value,i)=>{
    body.push(i?15:0,176,74,value);
    if(!i) body.push(0,144,pitch,96);
  });
  body.push(15,128,pitch,0,0,255,47,0);
  return new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,0,0,body.length>>8,body.length&255,...body]);
}

export function notes(pitches,stagger=.19){
  const out=new Float32Array(Math.floor(rate*(1.4+stagger*pitches.length)));
  pitches.forEach((m,j)=>{
    const start=Math.floor(j*stagger*rate),f=hz(m);
    for(let i=start;i<out.length;i++){
      const t=(i-start)/rate,p=tau*f*t;
      out[i]+=.098*(Math.sin(p)+.24*Math.sin(2*p)+.09*Math.sin(3*p))*Math.min(1,t/.009)*Math.exp(-t*2.6);
    }
  });
  return out;
}

function bassSample(p,w,bar,depth){
  const b=w%1,v=w*([2,3,2,4][Math.floor(w)])%1;
  const mod=depth?(1-Math.cos(tau*v))*.5:.5;
  const gate=w>3.5&&bar%2?0:Math.min(1,b*3.8)*Math.min(1,(1-b)*14);
  return gate*(.32*Math.sin(p)+.17*Math.sin(2*p+mod*2.5*Math.sin(4*p)));
}
const progression=[[54,57,61],[50,54,57],[57,61,64],[52,56,59]];
export function solo(bar,depth){
  const beat=60/132;
  const data=new Float32Array(Math.round(rate*8*beat));
  for(let i=0;i<data.length;i++){
    const q=i/rate/beat,w=q%4,j=bar+Math.floor(q/4);
    const p=tau*hz(progression[j%4][0]-24)*w*beat;
    data[i]=bassSample(p,w,j,depth);
  }
  return data;
}

// An original 12-bar example. Keep its known chart separate from estimates.
export function demo(){
  const beat=60/132,duration=beat*48;
  const data=new Float32Array(Math.round(rate*duration));

  const chart=seq(12,j=>({startSeconds:j*4*beat,endSeconds:(j+1)*4*beat,chord:['F♯m','D','A','E'][j%4]}));
  let seed=129,last=0;
  for(let i=0;i<data.length;i++){
    const t=i/rate,q=t/beat,bar=Math.floor(q/4),b=q%1,dt=b*beat;
    const chord=progression[bar%4], drop=bar>=4;
    const air=(seed=seed*16807%2147483647)/1073741824-1;
    const noise=air-last;last=air;
    let x=0;
    if(q<15.5 || drop){
      if(drop || q<12) x+=.57*Math.sin(tau*(51*dt+2.3*(1-Math.exp(-dt*60))))*Math.exp(-dt*14);
      const off=(b+.5)%1*beat;
      x+=noise*.13*Math.exp(-off*43);
      if(Math.floor(q)%2) x+=air*.29*Math.exp(-dt*20);
      const stab=(b+.25)%1*beat;
      for(const m of chord){
        const p=tau*hz(m+12)*stab;
        x+=(Math.sin(p)+.28*Math.sin(2*p))*.085*Math.exp(-stab*(drop?15:6));
      }
      if(!drop) x+=air*.08*(q/16)**3;
      else {
        const w=q%4,p=tau*hz(chord[0]-24)*w*beat;
        x+=bassSample(p,w,bar,true);
      }
    }
    data[i]=Math.tanh(x*1.3)*.88;
  }
  return {file:new File([wav(data)],'Night Shift — 132 BPM.wav',{type:'audio/wav'}),chart,start:16*beat};
}
