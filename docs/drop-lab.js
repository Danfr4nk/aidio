import {hook,phrase,soften} from './hook.js?v=f87fb5e';
import {panel} from './hook-panel.js?v=f87fb5e';
import {viewer} from './flight.js?v=f87fb5e';
import {seq,clamp,names,time,refine,indexMix,entries,inspect,relatives} from './drop-engine.js';
import {solo,table,curve,synth,midi,wav,notes} from './drop-sound.js?v=f87fb5e';
import {parseChord,parsePitch} from './music-layers.js';
import {DRUMS} from './element-timeline.js';
import {makeZip} from './zip.js';

const $=id=>document.getElementById('dl-'+id);
const colors=['#e9fe70','#75dcff','#ff987a','#cfafff'];
const bands=['Sub','Body','Presence','Air'];
const db=x=>(x>0?'+':'')+x.toFixed(1)+' dB';
const button=(text,attr)=>'<button type="button" '+attr+'>'+text+'</button>';
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const beatLabel=i=>'Bar '+(1+Math.floor(i/4))+' · beat '+(i%4+1);
function trace(values,color,w=800,h=100,lo=0,hi=127){
  const path=values.map((v,i)=>(i?'L':'M')+(i*w/(values.length-1)).toFixed(1)+' '+(5+(h-10)*clamp((hi-v)/(hi-lo),0,1)).toFixed(1)).join('');
  return '<path d="'+path+'" fill="none" stroke="'+color+'" stroke-width="2" vector-effect="non-scaling-stroke"/>';
}
const svg=(body,w=800,h=100)=>'<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none" aria-hidden="true">'+body+'</svg>';
const lines=(n,h=100,w=800)=>seq(n,i=>'<path d="M'+(i*w/n)+' 0 v'+h+'" stroke="'+(i%4?'#292e35':'#454a53')+'"/>').join('');
function impact(a){
  if(!a.delta) return ['No lead-in available','Choose a later entrance to measure its contrast with the preceding bar.'];
  const [sub,body,mid,,mix]=a.delta;
  if(a.post[4]<-65) return ['Little audible signal','Move the marker to a louder part of the track.'];
  if(sub>=6 && sub-mix>4 && a.post[0]>-46)
    return ['The bottom comes back','Sub rises '+db(sub)+' while the mix changes '+db(mix)+'. Try cutting the lows from the build, then opening the filter or unmuting a separate sub on beat one. Compare that entrance without its lead-in.'];
  if(mix>4) return ['The whole mix steps up','The first bar gains '+db(mix)+'. Listen for layers returning together. Try shortening reverb tails and leaving the final eighth empty before the first hit.'];
  if(mid>body+4 && mid>2) return ['The attack moves forward','Presence changes '+db(mid)+' against '+db(body)+' in the body. Try a short, bright transient over a darker sustained bass. A vocal or cymbal can create the same shift.'];
  if(sub< -4) return ['The low end recedes','Sub moves '+db(sub)+'. This could be a break or response phrase. Try a bass rest under the brighter part, then bring the fundamental back.'];
  return ['Check the rhythm','The full mix changes '+db(mix)+'. Listen for a sharp attack after a rest. Shift the marker if the first hit sits on the wrong side of the comparison.'];
}
function patchAdvice(a){
  const p=a.periodicity;
  const fall=a.attack[0]-a.tail[0];
  const first=fall>4 && a.attack[0]>-45 && a.end-a.start>=a.beat-.001?'Sub falls '+fall.toFixed(1)+' dB from the first 130 ms into the rest of beat one. Try a short kick tail with the bass ducked on impact. A short bass note could also do it.':
    a.post[0]>-42?'Try a clean sine under a separate, filtered mid bass. Shorten the mid layer and leave the fundamental sustained to compare their jobs.':'There is little sustained sub here. Check whether a vocal or percussion carries the phrase.';
  return first+' '+(p?'Body relative to sub repeats about every '+(+p.beats.toFixed(2))+' '+(p.beats===1?'beat':'beats')+' ('+Math.round(p.beats*a.beat*1000)+' ms, r = '+p.score+'). Try a synced filter or volume envelope at that spacing. Repeated drums can produce the same pulse.':'No clear repeating low-band movement at the tested divisions. Try drawing the contour by hand before reaching for a synced LFO.');
}
export function createLab(audio,download){
  let ctx,voice,raf,buffer,ix,a,bpm,start,selected,chart,key,manual=false,demo=false,choice,tab='mix',match,osc,cc,base,pitch;
  let map,report,p;
  const root=$('lab');
  const flight=viewer(audio,t=>{
    const prev=choice.filter(x=>x.s<=t).sort((a,b)=>b.s-a.s)[0];
    const anchor=prev?.s??start;
    const beat=60/bpm;
    const s=anchor+Math.floor((t-anchor)/(beat*32))*beat*32;
    jump(Math.max(0,s));
    choose(Math.floor((t-start)/beat+.00001));
    switchTab('mix');
    $('bars').scrollIntoView({block:'start'});
  });
  function stop(){
    cancelAnimationFrame(raf);
    if(voice){voice.onended=null;voice.stop();voice.disconnect();voice=null;}
    $('play').textContent='Loop 2 bars';
    $('cursor').hidden=$('scan').hidden=true;
    $('playing').textContent='';
    $('h-head').hidden=true;
    $('h-status').textContent='';
    root.querySelectorAll('.now').forEach(el=>el.classList.remove('now'));
    root.querySelectorAll('.audition').forEach(el=>el.classList.remove('audition'));
  }
  audio.addEventListener('play',stop);
  function play(action,el){
    stop();audio.pause();
    ctx??=new AudioContext();
    ctx.resume().catch(()=>{$('playing').textContent='Tap play again to enable audio.';});
    const two=a.beat*8,loop=action==='loop';
    let s=base,e=Math.min(buffer.duration,s+two),data=null,onGrid=true;
    if(action==='bar')e=Math.min(buffer.duration,base+4*a.beat);
    if(action==='beat'){s=a.beats[selected].s;e=Math.min(buffer.duration,s+a.beat);}
    if(action==='lead'||action==='cold'){
      s=action==='lead'?Math.max(0,start-a.beat*4):start;e=Math.min(buffer.duration,start+a.beat*4);
    }
    if(action==='match'){s=match.s;e=Math.min(buffer.duration,s+two);onGrid=false;}
    if(action==='motion'||action==='flat')data=synth(osc,action==='flat'?cc.map(()=>64):cc,a.beat,pitch);
    if(['arpeggio','opposite','chord','root'].includes(action)){
      const {pitches,alt}=lesson();
      data=notes(action==='root'?[pitches[0]]:action==='opposite'?alt:pitches,action==='arpeggio'?.21:0);
      onGrid=false;
    }
    if(action==='count'){
      data=new Float32Array(Math.round(a.beat*4*44100));
      for(let i=0;i<data.length;i++){
        const t=i/44100,x=t%a.beat;
        data[i]=.14*Math.sin((t<a.beat?1380:880)*Math.PI*2*x)*Math.exp(-x*60);
      }
    }
    const model=['tone','freeze','shift'].includes(action);
    const pair=action==='pair'?report.best:null;
    if(action==='whole'){s=start;e=Math.min(buffer.duration,start+a.beat*32);}
    if(action==='raw'||action==='soft'){s=p.s;e=s+p.span;}
    if(action==='bassOn'||action==='bassOff')data=solo(Math.round((base*132/60)/4),action==='bassOn');
    if(model){
      const values=action==='shift'?p.cc.slice(-16).concat(p.cc.slice(0,-16)):action==='freeze'?p.cc.map(()=>64):p.cc;
      data=synth(table('ramp'),values,a.beat,48+lesson().pc);
    }
    const src=ctx.createBufferSource();
    let node=src;
    if(data){
      const b=ctx.createBuffer(1,data.length,44100);b.copyToChannel(data,0);src.buffer=b;
      s=0;e=b.duration;
    }else if(action==='soft'||pair){
      const rate=buffer.sampleRate,n=Math.max(1,Math.round(rate*(pair?two:p.span)));
      const b=ctx.createBuffer(buffer.numberOfChannels,n*(pair?2:1),rate);
      for(let k=0;k<buffer.numberOfChannels;k++){
        const ch=buffer.getChannelData(k),out=b.getChannelData(k);
        if(pair){
          [pair.j,pair.i].forEach((j,index)=>{
            const at=Math.round(report.cuts[j].s*rate);
            out.set(ch.subarray(at,at+n),index*n);
            for(let t=0;t<Math.min(180,n);t++){
              out[index*n+t]*=t/180;out[(index+1)*n-t-1]*=t/180;
            }
          });
        }else{
          const at=Math.round(p.s*rate);
          out.set(soften(ch.subarray(at,at+n),rate,p,a.beat));
        }
      }
      src.buffer=b;s=0;e=b.duration;
    }else src.buffer=buffer;
    function filter(type,hz){
      const f=ctx.createBiquadFilter();f.type=type;f.frequency.value=hz;f.Q.value=-3;
      node.connect(f);node=f;
    }
    if(loop){
      const mode=$('focus').value;
      if(mode==='low') filter('lowpass',150);
      if(mode==='mid'){filter('highpass',150);filter('lowpass',4000);}
      if(mode==='top') filter('highpass',4000);
    }
    const volume=ctx.createGain();node.connect(volume);volume.connect(ctx.destination);
    const t0=ctx.currentTime+.015,duration=e-s;
    volume.gain.setValueAtTime(0,t0);volume.gain.linearRampToValueAtTime(.86,t0+Math.min(.004,duration/3));
    if(loop){src.loop=true;src.loopStart=s;src.loopEnd=e;src.start(t0,s);}
    else {
      volume.gain.setValueAtTime(.86,t0+Math.max(duration/2,duration-.015));
      volume.gain.linearRampToValueAtTime(0,t0+duration);
      src.start(t0,s,duration);
    }
    voice=src;src.onended=()=>{if(voice===src)stop();};
    if(loop)$('play').textContent='Stop loop';
    el.classList.add('audition');
    let lastCut=-1;
    function tick(){
      if(voice!==src)return;
      const t=Math.max(0,ctx.currentTime-t0)%duration;
      const current=pair?report.cuts[t<two?pair.j:pair.i].s+t%two:(data||action==='soft'?base:s)+t;
      const cut=Math.floor((current-start+.00001)/two);
      if(cut!==lastCut){
        lastCut=cut;
        [...$('hook-map').children].forEach((el,j)=>el.classList.toggle('now',onGrid&&j===cut));
      }
      $('h-head').hidden=!onGrid||current<base||current>=base+two;
      $('h-head').style.left=100*(current-base)/two+'%';
      $('h-status').textContent=(model?'Synth · ':action==='soft'?'Softened mix · ':pair?(t<two?'A · ':'B · '):'')+time(current);
      const pos=(current-start)/(a.beat*32);
      $('cursor').hidden=!onGrid||pos<0||pos>1;
      $('cursor').style.left=100*pos+'%';
      $('scan').hidden=!onGrid||current<base||current>=base+two;
      $('scan').style.left=100*(current-base)/two+'%';
      $('playing').textContent=onGrid&&current>=start?beatLabel(Math.floor((current-start)/a.beat))+' · '+time(current):data?'Synth example':time(current);
      raf=requestAnimationFrame(tick);
    }
    tick();
  }
  function lesson(){
    const b=a.beats[selected],c=parseChord(b.chord);
    const pc=c?.root??parsePitch((key||ix.r.keyEstimate.candidate||'').split(' ')[0])??0;
    const minor=c?c.quality==='m':(key||ix.r.keyEstimate.candidate||'').endsWith('minor');
    const triad=c?.tones??[pc,(pc+(minor?3:4))%12,(pc+7)%12];
    const pitches=triad.map(n=>48+pc+(n-pc+12)%12);
    return {c,pc,minor,pitches,alt:[48+pc,48+pc+(minor?4:3),55+pc]};
  }
  function teach(){
    const b=a.beats[selected],{c,minor,pitches,alt}=lesson();
    const labels=pitches.map(x=>names[x%12]),simple=!c||['m',''].includes(c.quality);
    const label=c?b.chord:labels[0]+(minor?'m':'');
    const k=key||ix.r.keyEstimate.candidate;
    $('key').textContent=(key?'Chart key · ':'Estimated key · ')+(k||'unclear')+(!key && ix.r.keyEstimate.status==='ambiguous'?' · uncertain':'');
    $('harmony').textContent=(c?(chart.length?'Chart':'Candidate'):'Practice chord')+' · '+label+(b.degree?'  /  '+b.degree:'');
    $('piano').innerHTML=pitches.map((n,i)=>'<div><b>'+labels[i]+'</b><small>'+(['Root',simple?'Third':'Middle','Top'][i])+' · +'+(n-pitches[0])+'</small></div>').join('');
    $('theory').textContent=(c?'':'No stable chord label here. This is an example to audition. ')+
      (simple?'Start on '+labels[0]+'. Count '+(minor?3:4)+' piano keys upward, including black keys but excluding the start. That gives '+labels[1]+', the '+(minor?'minor':'major')+' third. Move just that note to '+names[alt[1]%12]+' to hear the '+(minor?'major':'minor')+' version.':'This chord uses intervals of '+(pitches[1]-pitches[0])+' and '+(pitches[2]-pitches[0])+' semitones above its root.')+
      (b.degree?' The numeral places its root relative to '+k.split(' ')[0]+'. For basic triads, lowercase means minor and uppercase means major.':'')+
      (c?.bass!=null?' The slash calls for '+names[c.bass]+' in the bass. The example plays the upper chord in root position.':'');
    $('opposite').hidden=!simple;
    $('opposite').textContent='Try '+(minor?'major':'minor');
    const beat=+(a.beat*1000).toFixed(1);
    $('rhythm').textContent='At '+bpm+' BPM, each beat lasts '+beat+' ms. Divide by four for sixteenths ('+Math.round(beat/4)+' ms). Count “'+(selected%4+1)+' e & a”. Markers show attacks near each slot.';
    const slots=seq(4,i=>b.attacks.filter(h=>Math.round(h.ms/beat*4)===i).length);
    $('slots').innerHTML=[selected%4+1,'e','&','a'].map((x,i)=>'<span class="'+(slots[i]?'filled':'')+'">'+x+'</span>').join('');
    $('timing').textContent=b.attacks.map(h=>(h.ms>0?'+':'')+h.ms+' ms · '+(h.sounds.join(' / ')||'attack')).join('    |    ')||'No clear new attack. The sound may sustain across this beat.';
    $('tone').textContent=beatLabel(selected)+' · '+time(b.s);
  }

  function percussion(){
    const bar=a.beats.slice(Math.floor(selected/4)*4,Math.floor(selected/4)*4+4);
    const matrix=seq(4,()=>Array(16).fill(0));
    let off=0;
    for(const b of bar){
      for(const h of b.attacks){
        const step=Math.round((b.s-base+h.ms/1000)*4/a.beat);
        if(step<0 || step>=16)continue;
        const matches=DRUMS.map((name,i)=>h.sounds.includes(name)?i:-1).filter(x=>x>=0);
        for(const j of matches.length?matches:[3])matrix[j][step]++;
        if(step%4)off++;
      }
    }
    const score=demo && $('score').checked;
    $('score-row').hidden=!demo;
    if(score){
      for(const row of matrix) row.fill(0);
      off=0;
      for(let q=0;q<48;q+=.5){
        const pos=Math.round((q*60/132-base)*4/a.beat);
        if(pos<0||pos>=16||q===15.5)continue;
        if(!Number.isInteger(q)){matrix[2][pos]++;if(pos%4)off++;}
        else{
          if(q<12||q>=16)matrix[0][pos]++;
          if(q%2===1)matrix[1][pos]++;
        }
      }
    }
    $('pattern').textContent='Bar '+(Math.floor(selected/4)+1)+(score?' · programmed drums':' · drum candidates');
    $('drum-note').textContent=score?'Known kick, clap and hat events in Night Shift, rounded to this grid. Clear the checkbox to compare the detector.':'Estimated from mix attacks and short low pulses. Other includes unclassified attacks. A bright synth can register as a hat.';
    const words=['Kick','Clap','Hat','Other'];
    $('drums').innerHTML=['Count',...words].map((name,j)=>'<div><small>'+name+'</small>'+seq(16,i=>{
      if(!j)return '<span>'+([Math.floor(i/4)+1,'e','&','a'][i%4])+'</span>';
      const active=matrix[j-1][i]>0;
      return '<span style="background:'+(active?colors[j-1]:'#22252c')+'" aria-label="'+name+' slot '+(i+1)+(active?' hit':' empty')+'">'+(active?'•':'')+'</span>';
    }).join('')+'</div>').join('');
    const kicks=matrix[0].flatMap((x,i)=>x?[i]:[]);
    const pattern=[0,4,8,12].every(i=>kicks.includes(i))?'A kick candidate lands on all four beats. Try a four-on-the-floor foundation. ':
      kicks.length?'Kick candidates land on steps '+kicks.map(i=>i+1).join(', ')+'. Try those steps in a 16-step drum clip. ':'No clear kick pattern. Use the low-pass loop to check it by ear. ';
    $('groove').textContent=score?'This is the programmed score. Compare it with the estimates to hear where the bass can mask a kick.':pattern+off+' attacks land between the quarter notes.'+(off?' Try moving one onto the nearest beat in your DAW.':'');
    return matrix;
  }
  function design(){
    const k=+$('band').value;
    const full=base+8*a.beat<=buffer.duration+.0001;
    cc=curve(ix,base,a.beat,k);
    match=full?relatives(ix,base,a.beat,k):null;
    osc=table($('wave').value);
    pitch=36+lesson().pc;
    $('contour').innerHTML=svg(lines(8)+trace(cc,colors[k]));
    $('cycles').innerHTML=svg([0,4,8,12,15].map((n,i)=>'<g transform="translate('+i*160+' 0)">'+trace(seq(256,j=>osc[2048*n+8*j]),i===0?colors[1]:colors[0],145,100,-1,1)+'</g>').join(''));
    $('origin').textContent='From '+time(base)+' · '+bands[k]+' movement · '+names[pitch%12]+'2';
    $('synth-note').textContent=full && Math.max(...cc)-Math.min(...cc)<5?'This band shows very little motion after removing the pulse. Try another band or bar.':full?'The repeating two-beat pulse has been subtracted. What remains moves one held note through 16 waveform shapes. Compare it with frame 8 held still.':'This selection ends before two full bars. Move back to audition or export the motion.';
    $('match').hidden=!match;
    $('match').textContent=match?'Hear '+time(match.s)+' · r '+match.score:'';
    $('similar').textContent=match?'Closest match for this band on the two-bar grid. Correlation measures contour similarity, not instrument identity.':'No comparable two-bar return cleared the threshold.';
    for(const id of ['motion','flat','kit']) $(id).disabled=!full;
    $('instruction').textContent='Bitwig · Start with Wavetable in Polymer or The Grid. Load the example WAV as 16 cycles of 2,048 samples. Route MIDI CC74 to table position, set the scan range to taste and keep a clean sine one octave below. The waveform is a suggested starting point.';
    ix.r.dropLab={grid:'4/4, local to selected entrance',bandEdgesHz:[30,90,700,4000,12000],levelOrder:'sub, body, presence, air, full mix in dBFS',analysis:a,
      selectedBeat:selected+1,selectedBarGrid:{source:demo && $('score').checked?'programmed drum score':'estimated',rows:['kick','clap','hat','other'],counts:percussion()},entryCandidates:choice.map(x=>x.s),recipe:patchAdvice(a),impact:impact(a),
      motion:full?{atSeconds:base,band:bands[k],nearest:match,cc74:cc,pointsPerBeat:32,exampleTable:$('wave').value}:null};
  }
  function choose(i){
    stop();
    selected=clamp(i,0,a.beats.length-1);
    base=start+Math.floor(selected/4)*4*a.beat;
    const row=a.beats[selected];
    $('reading').textContent=beatLabel(selected)+' · '+time(row.s)+' · '+(row.chord||'chord unclear');
    $('levels').innerHTML=seq(4,j=>'<span style="color:'+colors[j]+'">'+bands[j]+' '+row.db[j].toFixed(1)+'</span>').join('');
    $('attack').textContent=row.attacks.map(h=>(h.ms>=0?'+':'')+h.ms+' ms '+(h.sounds.join(' / ')||'attack')).join(' · ')||'No marked attack on this beat.';
    [...$('bars').children].forEach((el,j)=>el.setAttribute('aria-pressed',j===Math.floor(selected/4)));
    [...$('beats').children].forEach((el,j)=>{el.setAttribute('aria-pressed',j===selected%4);el.disabled=!a.beats[Math.floor(selected/4)*4+j];});
    $('highlight').style.left=selected/32*100+'%';
    $('previous').disabled=selected===0;$('next').disabled=selected===a.beats.length-1;
    teach();design();
    const bar=Math.floor(selected/4);
    p=bar%2?phrase(ix,a,bar):report.cuts[bar/2];
    panel(root,report,p,escape);
    const demoBeat=(p.s-16*60/132)*132/60;
    $('actual').hidden=true;
    if(demo&&Math.abs(bpm-132)<.001&&demoBeat>=-.003&&Math.abs(demoBeat/8-Math.round(demoBeat/8))<.001&&p.full){
      $('actual').hidden=false;
      $('cue').textContent='Programmed in Night Shift · The bass changes tone 2, 3, 2, then 4 times across four beats. The pitch holds for the bar. Lock the modulation and listen for what survives. The pitch changes, the pulsing volume and the gap at the end all stay in place.';
      $('plan').textContent='The demo uses phase modulation. A sine at four times the bass frequency changes the phase of a sine at twice the bass frequency. Move the modulation depth 2, 3, 2 and 4 times per beat in succession. The line above includes the stabs and hats too. Compare it with what was programmed.';
    }
    ix.r.dropLab.hook={summary:report.story,match:report.best,phrases:report.cuts.map(({s,title,tip,recipe,peaks,cc})=>({s,title,tip,recipe,peaks,cc}))};
  }
  function render(){
    stop();
    flight.set(ix,map,bpm,choice,chart);
    a=inspect(ix,start,bpm,chart,key);
    $('start').value=+start.toFixed(3);
    $('tempo').value=bpm;
    $('entries').innerHTML=choice.map((x,i)=>button(time(x.s),'data-entry="'+i+'" aria-pressed="'+(Math.abs(start-x.s)<.01)+'"')).join('')||'<small>No confident bass return. Set a start time or use the playhead.</small>';
    $('grid-note').textContent=(manual?'Custom grid':demo?'Demo grid':ix.r.musicalTime.bpm?'Estimated grid · '+ix.r.musicalTime.status:'No tempo detected · 120 BPM fallback')+' · 4/4 · beat one starts at the marker.';
    const scale=100/ix.r.durationSeconds;
    $('song').innerHTML=ix.r.sections.map(row=>{
      const s=row.startSeconds,e=row.endSeconds;
      const d=ix.levels(s,e);
      const type=d[4]<-48?'Quiet':d[0]>-24?'Bass forward':d[0]<d[4]-13?'Light lows':'Mixed';
      return '<button type="button" data-mark="'+s+'" style="width:'+((e-s)*scale)+'%;background:'+({Quiet:'#353941','Bass forward':'#aeba51','Light lows':'#407786',Mixed:'#746894'})[type]+'" title="'+type+' · '+time(s)+'" aria-label="'+type+' at '+time(s)+'"></button>';
    }).join('')+'<i style="left:'+start*scale+'%"></i>';
    $('structure').innerHTML=ix.r.sections.map(row=>{
      const s=row.startSeconds,e=row.endSeconds,d=ix.levels(s,e);
      const group=ix.r.form.repeatGroups.find(g=>g.sectionIds.includes(row.id));
      const flair=d[4]<-48?'Quiet':d[0]>-24?'Bass forward':d[0]<d[4]-13?'Light lows':'Mixed';
      const mark=choice.find(x=>x.s>=s&&x.s<e);
      return button(time(s)+' · '+((e-s)/(4*a.beat)).toFixed(1)+' bars · '+flair+(group?' · repeat '+escape(group.id):'')+(mark?' · bass entry '+time(mark.s):''),'data-mark="'+s+'"');
    }).join('');
    const n=a.cells.length;
    $('grid').innerHTML=svg(seq(4,k=>{
      const series=a.cells.map(row=>row[k]);
      const cells=series.map((v,j)=>'<rect x="'+(j*8+1)+'" y="'+(k*46+3)+'" width="7" height="37" rx="1" opacity="'+clamp(((v+60)/52)**3,.04,1).toFixed(2)+'" fill="'+colors[k]+'"/>').join('');
      return cells;
    }).join('')+lines(32,184,1024),1024,184);
    $('bars').innerHTML=seq(8,i=>button(String(i+1),'data-bar="'+i+'" aria-label="Bar '+(i+1)+'" '+(i*4>=a.beats.length?'disabled':''))).join('');
    $('beats').innerHTML=seq(4,i=>button('Beat '+(i+1),'data-beat="'+i+'"')).join('');
    const [title,body]=impact(a);
    $('impact').textContent=title;
    $('reason').textContent=body;
    $('stats').innerHTML=a.delta?[0,1,2,4].map(k=>'<div><small>'+(bands[k]||'Mix RMS')+'</small><strong>'+db(a.delta[k])+'</strong><small>'+a.pre[k].toFixed(1)+' to '+a.post[k].toFixed(1)+'</small></div>').join(''):'';
    $('lead').disabled=!a.pre;
    $('recipe').textContent=patchAdvice(a);
    const text=[];
    for(let j=0;j<a.beats.length;j+=4){
      const u=a.beats.slice(j,j+4);
      const chords=[...new Set(u.map(b=>b.chord).filter(Boolean))];
      const band=ix.levels(u[0].s,u.at(-1).e);
      const prev=j?ix.levels(a.beats[j-4].s,u[0].s):a.pre;
      const diff=prev?band.map((v,k)=>v-prev[k]):[];
      const strongest=diff.length?diff.slice(0,4).reduce((m,v,k)=>Math.abs(v)>Math.abs(diff[m])?k:m,0):0;
      const cue=!prev?'Start':Math.abs(diff[strongest])<2?'Steady':bands[strongest]+' '+db(diff[strongest]);
      const count=u.reduce((n,b)=>n+b.attacks.length,0);
      text.push(button('Bar '+(j/4+1)+' · '+time(u[0].s)+' · '+cue+' · '+count+' attacks · '+(chords.join(' / ')||'chord unclear'),'data-bar="'+j/4+'"'));
    }
    $('log').innerHTML=text.join('');
    $('bars-available').textContent=n<128?'Partial passage · dim empty columns extend past the audio.':'Select any beat in the grid. Brighter cells carry more energy.';
    report=hook(ix,a);
    choose(0);
  }
  function jump(s){
    start=clamp(s,0,Math.max(0,buffer.duration-.05));
    audio.pause();audio.currentTime=start;
    render();
  }
  function getEntries(){
    const list=entries(ix,bpm);
    const s=16*60/132;
    return demo?[{s},...list.filter(x=>Math.abs(x.s-s)>.55)]:list;
  }
  function setTempo(value){
    bpm=clamp(value,30,300);manual=true;
    choice=getEntries();
    render();
  }
  function switchTab(name){
    tab=name;
    root.querySelectorAll('[data-tab]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.tab===tab));
    root.querySelectorAll('[data-view]').forEach(el=>el.hidden=el.dataset.view!==tab);
  }
  async function kit(){
    const b=a.beats[selected];
    const text=['# Aidio · Drop Lab',ix.r.fileName,'',time(base)+' · '+bpm+' BPM · 4/4 · two bars', $('origin').textContent,
      '',...impact(a),patchAdvice(a),'', $('instruction').textContent,
      'Map the CC74 points in motion.mid to table position (0–127). Each frame in the mono PCM file spans 2048 samples. The rendered audio uses linear interpolation between frames.',
      '','Theory at '+time(b.s),$('harmony').textContent,$('theory').textContent,'',
      'Mono spectral measurements. The proposed oscillator is illustrative. The original preset and processing chain are unknown.'].join('\n');
    const files=[['readme.md',text],['motion.mid',midi(cc,bpm,pitch)],['table-'+$('wave').value+'.wav',wav(osc)],
      ['one-note.wav',wav(synth(osc,cc,a.beat,pitch))],['passage.json',JSON.stringify(ix.r.dropLab,null,2)]];
    const name=ix.r.fileName;
    download(await makeZip(files.map(([path,data])=>({path,data}))),'-drop.zip','application/zip',name);
  }
  root.onclick=ev=>{
    const el=ev.target.closest('button');
    if(!el || !ix) return;
    const d=el.dataset;
    if('cut' in d){choose(+d.cut*8);play('raw',$('hook-map').children[+d.cut]);}
    if(el===$('h-stop')){stop();audio.pause();}
    if(el===$('h-midi'))download(new Blob([midi(p.cc,bpm,48+lesson().pc)]),'-brightness.mid','audio/midi',ix.r.fileName);
    if('entry' in d) jump(choice[+d.entry].s);
    if('mark' in d) jump(+d.mark);
    if('bar' in d) choose(+d.bar*4);
    if('beat' in d) choose(Math.floor(selected/4)*4 + +d.beat);
    if('tab' in d) switchTab(d.tab);
    if('nudge' in d) jump(start+Number(d.nudge)*a.beat);
    if('move' in d) choose(selected+Number(d.move));
    if('listen' in d){
      try{if(d.listen==='loop'&&voice?.loop)stop();else play(d.listen,el);}
      catch(e){stop();$('playing').textContent='Playback failed. '+e.message;}
    }
    if(el===$('anchor'))jump(audio.currentTime);
    if(el===$('stop')){stop();audio.pause();}
    if(el===$('kit'))kit().catch(e=>{$('playing').textContent='Export failed. '+e.message;});
  };
  $('grid').onclick=e=>{
    const rect=$('grid').getBoundingClientRect();
    choose(Math.floor(32*(e.clientX-rect.left)/rect.width));
  };
  $('start').onchange=e=>e.target.value===''?render():jump(+e.target.value);
  $('tempo').onchange=e=>e.target.value===''?render():setTempo(+e.target.value);
  $('score').onchange=design;
  $('wave').onchange=$('band').onchange=()=>{stop();design();};
  $('focus').onchange=()=>{if(voice?.loop)play('loop',$('play'));};
  return {
    fly(){flight.open();},
    clear(){flight.reset();stop();map=ix=buffer=a=null;root.hidden=true;},
    init(r,mapData,decoded,example,rows,tonic){
      if(decoded.duration<.2) return;
      map=mapData;buffer=decoded;ix=indexMix(r,map);chart=rows;key=tonic;demo=!!example;manual=false;$('score').checked=demo;
      bpm=demo?132:clamp(refine(r)||120,30,300);
      choice=getEntries();start=example?.start??choice[0]?.s??0;
      root.hidden=false;switchTab('mix');render();
    },
    update(rows,tonic,grid){
      if(!ix)return;
      if(chart===rows && key===tonic && (!grid || bpm===grid.bpm))return;
      chart=rows;key=tonic;
      if(grid && grid.bpm!==bpm)setTempo(grid.bpm);
      else render();
    }
  };
}
