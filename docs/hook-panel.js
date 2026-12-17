import {time,seq} from './drop-engine.js';

export function panel(root,report,p,escape){
  const get=id=>root.querySelector('#dl-'+id);
  const {cuts,best,story}=report;
  get('story').textContent=story;
  get('pair').hidden=!best;
  get('pair').textContent=best?'Compare '+(2*best.j+1)+'–'+(2*best.j+2)+' → '+(2*best.i+1)+'–'+(2*best.i+2):'';
  get('hook-map').innerHTML=cuts.map((q,j)=>{
    const path=q.cc.map((v,i)=>(i?'L':'M')+(i*100/256).toFixed(1)+' '+(37-v*.26).toFixed(1)).join('');
    const label=q.full?(q.bar+1)+'–'+(q.bar+2):(q.bar+1)+'…';
    return '<button data-cut="'+j+'" aria-pressed="'+(p.bar===q.bar)+'">Bars '+label+'<svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d="'+path+'" stroke="currentColor" stroke-width="1.5" fill="none"/></svg><span>'+q.title+'</span></button>';
  }).join('');
  get('cue').textContent=p.tip;
  get('plan').textContent=p.recipe;
  const chords=p.chords.map(escape);
  get('h-line').innerHTML='<b>'+time(p.s)+'</b> &nbsp; '+(chords.length?chords.join(' → '):'Chord unclear');
  const dots=p.peaks.map(i=>'<circle r="6" cx="'+(i*3)+'" cy="'+(92-p.cc[i]*.64)+'" fill="#fff"/>').join('');
  const path=p.cc.map((v,i)=>(i?'L':'M')+(3*i)+' '+(92-v*.64)).join('');
  get('h-trace').innerHTML='<svg viewBox="0 0 768 100" preserveAspectRatio="none" aria-hidden="true">'+seq(8,i=>'<path d="M'+96*i+' 0v100" stroke="#494c51"/>').join('')+'<path d="'+path+' L'+(3*(p.cc.length-1))+' 100H0Z" fill="#bda1ff22"/><path d="'+path+'" fill="none" stroke="#cfafff" stroke-width="3"/>'+dots+'</svg>';
  get('h-proof').textContent=(best?'Matched pair · brightness correlation '+best.balance.toFixed(2)+' and upper-mid correlation '+best.accent.toFixed(2)+' after removing the average two-beat pulse. ':'')+'The line tracks 700 Hz–4 kHz relative to 90–700 Hz. Each clip is centered separately. White dots mark prominent peaks. Vocals, drums and overlapping sounds can change it. Chords come from the chart or the studio’s estimates.';
  root.querySelectorAll('[data-model]').forEach(el=>el.disabled=!p.full||!p.dynamic);
  get('soft').disabled=!p.dynamic;
  get('h-caption').textContent=p.dynamic&&p.full?'Soften reduces bright peaks across the mix. One note transfers the line to a synth. Freeze holds its tone steady. Shift delays the line by ⅛ note.':'Try another phrase for a full two-bar synth comparison.';
}
