// Dependency-free, local browser acoustic engine; also importable by Node tests.
// FFT windowed power combines channels without cancellation.
const EPS=1e-12;
const BANDS=[[20,60],[60,150],[150,400],[400,1000],[1000,3000],[3000,8000],[8000,20000]];
const NOTES=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const db=x=>20*Math.log10(Math.max(x,EPS));
const mean=x=>x.length?x.reduce((a,b)=>a+b,0)/x.length:0;
function std(x){const m=mean(x);return Math.sqrt(mean(x.map(v=>(v-m)**2)))}
const sum=x=>x.reduce((a,b)=>a+b,0);
const argmax=x=>x.reduce((b,v,i)=>v>x[b]?i:b,0);
function quantile(a,q){const x=[...a].sort((a,b)=>a-b);if(!x.length)return null;let p=(x.length-1)*q,i=Math.floor(p);return x[i]+(x[Math.min(i+1,x.length-1)]-x[i])*(p-i)}
function corr(a,b){const ma=mean(a),mb=mean(b);let s=0,x=0,y=0;for(let i=0;i<a.length;i++){let u=a[i]-ma,v=b[i]-mb;s+=u*v;x+=u*u;y+=v*v}return s/Math.max(Math.sqrt(x*y),EPS)}
function makeFFT(n){
 const bitrev=new Uint32Array(n),cos=new Float64Array(n/2),sin=new Float64Array(n/2);
 for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;bitrev[i]=j}
 for(let k=0;k<n/2;k++){cos[k]=Math.cos(2*Math.PI*k/n);sin[k]=Math.sin(2*Math.PI*k/n)}
 return (r,im,inverse=false)=>{
  for(let i=0;i<n;i++){const j=bitrev[i];if(i<j){[r[i],r[j]]=[r[j],r[i]];[im[i],im[j]]=[im[j],im[i]]}}
  for(let len=2;len<=n;len*=2){let half=len/2,step=n/len;for(let i=0;i<n;i+=len)for(let j=0;j<half;j++){let a=i+j,b=a+half,k=j*step,c=cos[k],s=(inverse?1:-1)*sin[k],u=r[b]*c-im[b]*s,v=r[b]*s+im[b]*c;r[b]=r[a]-u;im[b]=im[a]-v;r[a]+=u;im[a]+=v}}
  if(inverse)for(let i=0;i<n;i++){r[i]/=n;im[i]/=n}
 };
}
// Autocorrelation by direct sparse lag search on a low-rate, strongest channel window.
function pitchCandidate(ch,start,n,sr){
 const stride=Math.max(1,Math.floor(sr/6000)),rate=sr/stride,count=Math.ceil(n/stride),v=new Float32Array(count);
 let m=0;for(let i=0;i<count;i++){v[i]=ch[start+i*stride]||0;m+=v[i]}m/=count;
 let energy=0;for(let i=0;i<count;i++){v[i]-=m;energy+=v[i]*v[i]}if(energy<1e-7)return [null,null];
 const lo=Math.max(2,Math.floor(rate/1000)),hi=Math.min(Math.floor(count/2),Math.ceil(rate/45)),ac=new Float32Array(hi+2);
 for(let lag=lo-1;lag<=hi+1;lag++){let s=0,a=0,b=0;for(let i=0;i<count-lag;i++){let x=v[i],y=v[i+lag];s+=x*y;a+=x*x;b+=y*y}ac[lag]=s/Math.max(EPS,Math.sqrt(a*b))}
 let max=0;const peaks=[];for(let lag=lo;lag<=hi;lag++)if(ac[lag]>=ac[lag-1]&&ac[lag]>ac[lag+1]){peaks.push(lag);max=Math.max(max,ac[lag])}
 if(max<.55)return [null,null];const lag=peaks.find(l=>ac[l]>=max*.94);const a=ac[lag-1],b=ac[lag],c=ac[lag+1],den=a-2*b+c,d=den?Math.max(-.5,Math.min(.5,.5*(a-c)/den)):0;return [rate/(lag+d),b];
}
function peaks(x,minGap=1,minHeight=0){const out=[];for(let i=1;i<x.length-1;i++)if(x[i]>x[i-1]&&x[i]>=x[i+1]&&x[i]>=minHeight){if(out.length&&i-out.at(-1)<minGap){if(x[i]>x[out.at(-1)])out[out.length-1]=i}else out.push(i)}return out}
function modulation(v,dt){
 if(v.length<100||std(v)<EPS)return [];const length=Math.min(512,v.length),n=2**Math.ceil(Math.log2(length)),transform=makeFFT(n),r=new Float64Array(n),im=new Float64Array(n),p=new Float64Array(n/2+1);
 let windows=0;for(let a=0;a+length<=v.length;a+=Math.floor(length/2)){let m=0;for(let i=0;i<length;i++)m+=v[a+i];m/=length;r.fill(0);im.fill(0);for(let i=0;i<length;i++)r[i]=(v[a+i]-m)*(.5-.5*Math.cos(2*Math.PI*i/(length-1)));transform(r,im);for(let i=0;i<p.length;i++)p[i]+=r[i]**2+im[i]**2;windows++}
 const lo=Math.ceil(.2*n*dt),hi=Math.min(p.length-1,Math.floor(12*n*dt));let total=0;for(let i=lo;i<=hi;i++)total+=p[i];
 if(total<EPS||!windows)return [];
 return peaks(p).filter(i=>i>=lo&&i<=hi).sort((a,b)=>p[b]-p[a]).slice(0,3).map(i=>({rate_hz:i/(n*dt),relative_power:p[i]/total}));
}
function rhythm(f,t,dt){
 const novelty=f.flux.map((x,i)=>x+Math.max(0,f.rms_dbfs[i]-(f.rms_dbfs[i-1]??f.rms_dbfs[i]))/60);
 const threshold=mean(novelty)+Math.max(.01,std(novelty)*.7),onsets=peaks(novelty,Math.max(1,Math.round(.08/dt)),threshold).filter(i=>f.rms_dbfs[i]>-75).map(i=>({t_s:t[i],strength:novelty[i],index:i}));
 const mu=mean(novelty),z=novelty.map(x=>x-mu),e=sum(z.map(x=>x*x)),lo=Math.floor(60/210/dt),hi=Math.min(z.length-1,Math.ceil(60/55/dt)),ac=new Float64Array(Math.max(0,hi+1));
 if(e>EPS)for(let lag=Math.max(1,lo-1);lag<=hi;lag++){let s=0;for(let j=lag;j<z.length;j++)s+=z[j]*z[j-lag];ac[lag]=s/e}
 const tempo_candidates=peaks(ac).filter(l=>l>=lo&&ac[l]>0).sort((a,b)=>ac[b]-ac[a]).slice(0,5).map(l=>{const a=ac[l-1],b=ac[l],c=ac[l+1],den=a-2*b+c;const offset=den?Math.max(-.5,Math.min(.5,.5*(a-c)/den)):0;return {bpm:60/((l+offset)*dt),periodicity:b}});
 const ambiguity=tempo_candidates.length>1?tempo_candidates.some((x,i)=>i>0&&x.periodicity>=tempo_candidates[0].periodicity*.65&&Math.abs(Math.log2(x.bpm/tempo_candidates[0].bpm)-Math.round(Math.log2(x.bpm/tempo_candidates[0].bpm)))<.08):false;
 return {onsets,tempo_candidates,ambiguity};
}
function harmony(c){
 if(std(c)<EPS||c.filter(x=>x>Math.max(...c)*.12).length<3)return [];
 const profiles=[[6.35,2.23,3.48,2.33,4.38,4.09,2.52,5.19,2.39,3.66,2.29,2.88],[6.33,2.68,3.52,5.38,2.60,3.53,2.54,4.75,3.98,2.69,3.34,3.17]];
 return profiles.flatMap((p,k)=>NOTES.map((note,i)=>({key:note+(k?' minor':' major'),profile_correlation:corr(c,c.map((_,j)=>p[(j-i+12)%12]))}))).sort((a,b)=>b.profile_correlation-a.profile_correlation).slice(0,5)
}
function sections(t,f,bands,duration,dt){
 const width=Math.max(1,Math.round(2/dt)),n=t.length,cols=[f.rms_dbfs,f.centroid_hz.map(x=>Math.log1p(x)),...BANDS.map((_,j)=>bands.map(b=>b[j]))];
 const all=cols.map(x=>{let m=mean(x),s=Math.max(std(x),.01),prefix=new Float64Array(n+1);for(let i=0;i<n;i++)prefix[i+1]=prefix[i]+Math.max(-6,Math.min(6,(x[i]-m)/s));return prefix});
 let d=new Float64Array(n);for(let i=width;i<n-width;i++)d[i]=Math.sqrt(sum(all.map(x=>((x[i+width]-2*x[i]+x[i-width])/width)**2)));
 const cut=peaks(d,Math.round(4/dt),Math.max(1,mean(d)+std(Array.from(d)))).filter(i=>t[i]>2&&t[i]<duration-2),bounds=[0,...cut.map(i=>t[i]),duration];
 return bounds.slice(0,-1).map((a,i)=>{let b=bounds[i+1],ix=t.map((v,j)=>v>=a&&v<b?j:-1).filter(j=>j>=0);return {start_s:a,end_s:b,label:'segment',change_score:i?d[cut[i-1]]:0,mean_rms_dbfs:ix.length?mean(ix.map(j=>f.rms_dbfs[j])):null,mean_centroid_hz:ix.length?mean(ix.map(j=>f.centroid_hz[j])):null}})
}
export function analyzePCM(channels,sr,source={},progress=()=>{}){
 if(!channels.length||!channels[0].length||sr<8000||sr>192000)throw Error('Unsupported decoded audio');
 const len=channels[0].length,duration=len/sr;if(duration>600||channels.length>8||len*channels.length>100000000)throw Error('Decoded audio exceeds 10 minutes / 100M samples');
 const n=Math.min(8192,Math.max(512,2**Math.round(Math.log2(sr*.093)))),hop=Math.max(1,Math.round(sr*.04)),dt=hop/sr,N=Math.ceil(len/hop),transform=makeFFT(n),r=new Float64Array(n),im=new Float64Array(n),power=new Float64Array(n/2+1),win=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/n)),freq=Float64Array.from(power,(_,i)=>i*sr/n);
 const features=['rms_dbfs','peak_dbfs','centroid_hz','bandwidth_hz','rolloff85_hz','flatness','flux','crest_db','zcr','stereo_correlation','side_fraction','dominant_hz','bass_peak_hz','pitch_candidate_hz','pitch_periodicity'];
 const f=Object.fromEntries(features.map(k=>[k,[]])),t=[],bands=[],chroma=[],spec=[],specT=[],specStride=Math.max(1,Math.ceil(N/1200)),edges=Array.from({length:65},(_,i)=>20*(Math.min(sr/2,20000)/20)**(i/64));
 const bandMap=Array.from(freq,h=>BANDS.findIndex(([a,b])=>a<=h&&h<b)),specMap=Array.from(freq,h=>h<20||h>=edges.at(-1)?-1:Math.min(63,Math.floor(64*Math.log(h/20)/Math.log(edges.at(-1)/20)))),chromaMap=Array.from(freq,h=>h<55||h>5000?-1:((Math.round(69+12*Math.log2(h/440))%12)+12)%12);
 let prev=new Float64Array(power.length),peak=0,clipped=0;
 for(const c of channels)for(let i=0;i<len;i++){const a=Math.abs(c[i]);if(!Number.isFinite(a))throw Error('Audio contains non-finite samples');if(a>peak)peak=a;if(a>=1)clipped++}
 for(let frame=0;frame<N;frame++){
  const start=frame*hop,valid=Math.min(n,len-start);power.fill(0);let energy=0,pk=0,zcr=0,strongest=0,biggest=0,lr=0,ll=0,rr=0,ls=0,rs=0,side=0,mid=0;
  for(let c=0;c<channels.length;c++){let en=0;const input=channels[c];im.fill(0);
   for(let i=0;i<n;i++){let v=input[start+i]||0;en+=v*v;pk=Math.max(pk,Math.abs(v));if(i&&i<valid&&(v<0)!==(input[start+i-1]<0))zcr++;r[i]=v*win[i]}
   energy+=en;if(en>biggest){biggest=en;strongest=c}transform(r,im);for(let j=0;j<power.length;j++)power[j]+=(r[j]**2+im[j]**2)/channels.length;
  }
  if(channels.length>1)for(let j=0;j<valid;j++){let l=channels[0][start+j],q=channels[1][start+j];ls+=l;rs+=q;ll+=l*l;rr+=q*q;lr+=l*q;side+=(l-q)**2/4;mid+=(l+q)**2/4}
  let total=Math.max(EPS,sum(power)),magTotal=0,cent=0,flat=0,flux=0,roll=0,variance=0,cum=0,dominant=1,bass=-1,ba=Array(7).fill(0),ch=Array(12).fill(0),sp=Array(64).fill(0);
  for(let j=0;j<power.length;j++)magTotal+=Math.sqrt(power[j]);magTotal=Math.max(EPS,magTotal);
  for(let j=0;j<power.length;j++){let p=power[j]/total,h=freq[j],m=Math.sqrt(power[j])/magTotal;cent+=p*h;flat+=Math.log(power[j]+EPS);if(frame)flux+=Math.max(0,m-prev[j]);prev[j]=m;cum+=p;if(!roll&&cum>=.85)roll=h;if(j&&power[j]>power[dominant])dominant=j;if(h>=25&&h<=250&&(bass<0||power[j]>power[bass]))bass=j;if(bandMap[j]>=0)ba[bandMap[j]]+=p;if(specMap[j]>=0)sp[specMap[j]]+=p}
  for(let j=1;j<power.length-1;j++){
   if(power[j]>power[j-1]&&power[j]>=power[j+1]&&power[j]/total>.0001){
    const a=Math.log(power[j-1]+EPS),b=Math.log(power[j]+EPS),c=Math.log(power[j+1]+EPS),den=a-2*b+c;
    const hz=(j+(den?Math.max(-.5,Math.min(.5,.5*(a-c)/den)):0))*sr/n;
    if(hz>=50&&hz<=5000){let pc=((Math.round(69+12*Math.log2(hz/440))%12)+12)%12;ch[pc]+=power[j]+power[j-1]+power[j+1]}
   }
  }
  for(let j=0;j<power.length;j++)variance+=power[j]/total*(freq[j]-cent)**2;
  let rms=Math.sqrt(energy/(n*channels.length)),p=pitchCandidate(channels[strongest],start,n,sr),cs=Math.max(EPS,sum(ch));
  const values=[db(rms),db(pk),cent,Math.sqrt(variance),roll,Math.exp(flat/power.length)/Math.max(EPS,total/power.length),flux,db(pk)-db(rms),zcr/(Math.max(1,valid-1)*channels.length),channels.length>1?(lr-ls*rs/valid)/Math.max(EPS,Math.sqrt(Math.max(0,(ll-ls*ls/valid)*(rr-rs*rs/valid)))):null,channels.length>1?side/Math.max(EPS,side+mid):null,freq[dominant],bass>=0?freq[bass]:null,...p];
  features.forEach((k,j)=>f[k].push(values[j]));const time=(start+valid/2)/sr;t.push(time);bands.push(ba);chroma.push(ch.map(x=>x/cs));if(frame%specStride===0){spec.push(sp);specT.push(time)}
  if(frame%64===0)progress(frame/N);
 }
 const active=t.map((_,i)=>f.rms_dbfs[i]>-75?i:-1).filter(i=>i>=0),summary={};for(const k of features){const x=active.map(i=>f[k][i]).filter(v=>v!=null&&Number.isFinite(v));if(x.length)summary[k]={median:quantile(x,.5),p10:quantile(x,.1),p90:quantile(x,.9)}}
 const mean_band_fraction=BANDS.map((_,j)=>mean(active.map(i=>bands[i][j]))),mean_chroma=NOTES.map((_,j)=>mean(active.map(i=>chroma[i][j]))),rh=rhythm(f,t,dt),segments=sections(t,f,bands,duration,dt),mod={};
 for(const k of ['rms_dbfs','centroid_hz','bandwidth_hz','flatness'])mod[k]=modulation(f[k],dt);mod.sub_fraction=modulation(bands.map(b=>b[0]),dt);
 const local_modulation=segments.filter(s=>s.end_s-s.start_s>=100*dt).map(s=>({start_s:s.start_s,end_s:s.end_s,features:Object.fromEntries(['rms_dbfs','centroid_hz','bandwidth_hz'].map(k=>[k,modulation(f[k].filter((_,i)=>t[i]>=s.start_s&&t[i]<s.end_s),dt)]))}));
 const event_envelopes=rh.onsets.map(e=>{const a=Math.max(0,e.index-Math.round(.12/dt)),b=Math.min(N,e.index+Math.round(.45/dt)+1),v=f.rms_dbfs.slice(e.index,b),p=e.index+argmax(v),base=Math.min(...f.rms_dbfs.slice(a,e.index+1)),peak=f.rms_dbfs[p],rise=f.rms_dbfs.slice(a,p+1),x=rise.findIndex(v=>v>=base+.1*(peak-base)),y=rise.findIndex(v=>v>=base+.9*(peak-base)),dec=f.rms_dbfs.slice(p,b).findIndex(v=>v<=peak-12);return {onset_s:e.t_s,peak_s:t[p],peak_dbfs:peak,local_rise_time_s:x>=0&&y>=0?(y-x)*dt:null,decay_12db_s:dec>=0?dec*dt:null}});
 const stride=Math.max(1,Math.ceil(N/6000)),take=a=>a.filter((_,i)=>i%stride===0);const wave={t_s:[],min:[],max:[]},bins=Math.min(1500,len);for(let b=0;b<bins;b++){let a=Math.floor(b*len/bins),end=Math.floor((b+1)*len/bins),lo=Infinity,hi=-Infinity;for(const c of channels)for(let i=a;i<end;i++){lo=Math.min(lo,c[i]);hi=Math.max(hi,c[i])}wave.t_s.push(a/sr);wave.min.push(lo);wave.max.push(hi)}
 const inferences=[];for(const [k,obs,interpretation] of [['centroid_hz','Recurring spectral brightness movement','Possible filtering, changing notes, layering or arrangement.'],['rms_dbfs','Recurring amplitude variation','Possible rhythmic dynamics, gates, ducking or repeated events.']])if(mod[k][0]?.relative_power>.15)inferences.push({observation:obs,evidence_path:'measurements.modulation.'+k,rate_hz:mod[k][0].rate_hz,interpretation,confidence:'low',not_established:'Specific synthesis, LFO, automation or compressor settings.'});
 const report={schema_version:'1.0.0',engine_version:'0.2.0-browser',source:{...source,sample_rate_hz:sr,channels:channels.length,duration_s:duration,frames:len},analysis:{window_samples:n,hop_samples:hop,timeline_stride:stride,time_reference:'window center, seconds from decoded audio start',spectral_method:'Hann-window multichannel mean power FFT; browser',active_threshold_dbfs:-75,units:{band_fraction:'fraction of FFT power',rms_dbfs:'dB relative to unit full scale',centroid_hz:'Hz',chroma:'relative pitch-class energy'}},measurements:{summary,band_edges_hz:BANDS,mean_band_fraction,overall_peak_dbfs:db(peak),clipped_sample_fraction:clipped/(len*channels.length),timeline:{t_s:take(t),features:Object.fromEntries(features.map(k=>[k,take(f[k])])),band_fraction:take(bands),chroma:take(chroma)},waveform:wave,spectrogram:{t_s:specT,edges_hz:edges,relative_power:spec},modulation:mod,local_modulation,event_envelopes,rhythm:{onsets:rh.onsets.map(({index,...e})=>e),tempo_candidates:rh.tempo_candidates,half_double_time_ambiguity:rh.ambiguity},harmony:{key_candidates:harmony(mean_chroma),mean_chroma},sections:segments},inferences,optional_estimators:{},limitations:['Mix-level measurements do not identify individual sources.','Browser decoding may resample compressed formats; source records the analysis rate and decode method. Native PCM WAV retains its rate.','Pitch, key and tempo are heuristic candidates. Spectral peaks are not notes.','Section boundaries are acoustic changes, not semantic labels. Modulation is recurrence, not recovered automation.','Browser mode does not run optional Python ML estimators.','No calibrated loudness, true peak or stem separation. Stereo metrics use first two channels.']};
 progress(1);return report;
}
export function briefFor(r){const m=r.measurements;return 'AIDIO ACOUSTIC EVIDENCE\nUse measured properties first. Do not treat hypotheses as proof of synth settings.\n\n'+JSON.stringify({schema_version:r.schema_version,source:r.source,analysis:r.analysis,summary:m.summary,mean_band_fraction:m.mean_band_fraction,modulation:m.modulation,local_modulation:m.local_modulation,tempo_candidates:m.rhythm.tempo_candidates,half_double_time_ambiguity:m.rhythm.half_double_time_ambiguity,sections:m.sections,onsets:m.rhythm.onsets.slice(0,300),event_envelopes:m.event_envelopes.slice(0,300),key_candidates:m.harmony.key_candidates,inferences:r.inferences,limitations:r.limitations},null,2)}
