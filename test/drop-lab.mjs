import assert from 'node:assert/strict';
import {analyze} from '../docs/analysis.js';
import {demo,table,wav,synth,midi,curve} from '../docs/drop-sound.js';
import {indexMix,entries,inspect,relatives,refine} from '../docs/drop-engine.js';
import {identifyElements} from '../docs/elements.js';
import {makeZip} from '../docs/zip.js';
const ex=demo(), raw=await ex.file.arrayBuffer();
function checkWav(buffer,n){
  const header=new DataView(buffer);
  assert.equal(header.getUint32(36),0x64617461);
  assert.equal(header.getUint32(40,true),2*n);
  assert.equal(buffer.byteLength,44+2*n);
  assert.equal(header.getUint32(24,true),44100);
}
checkWav(raw,Math.round(44100*48*60/132));
const samples=Float32Array.from(new Int16Array(raw,44),x=>x/32768);
function get(samples){
  const {map,report:r}=analyze([samples],44100,()=>{},true);
  r.elementMeasurements=identifyElements([samples],44100,{notes:r.melody.notes,onsets:r.rhythm.onsets});
  return indexMix(r,map);
}
const ix=get(samples);
const a=inspect(ix,ex.start,132,ex.chart,'F♯ minor');
assert.equal(a.beats.length,32);
assert.deepEqual(a.beats.filter((_,i)=>i%4===0).map(x=>x.degree),['i','♭VI','♭III','♭VII','i','♭VI','♭III','♭VII']);
assert.ok(a.delta[0]>20);
assert.ok(entries(ix,132).some(x=>Math.abs(x.s-ex.start)<.3));
assert.ok(Math.abs(refine(ix.r)-132)<1 || Math.abs(refine(ix.r)-66)<1);
assert.ok(relatives(ix,ex.start,60/132,2).score>.9);
assert.equal(inspect(ix,0,132).pre,null);
const cc=curve(ix,ex.start,60/132,2);
assert.equal(cc.length,256);
const mid=midi(cc,132,42);
assert.equal(new DataView(mid.buffer).getUint32(18),mid.length-22);
assert.equal(mid[30],176);assert.equal(mid[31],74);
assert.ok(cc.every(x=>x>=0&&x<=127));
for(const kind of ['ramp','fold','hollow']){
  const t=table(kind);
  assert.equal(t.length,16*2048);
  const sound=synth(t,cc,60/132,42);
  assert.ok(sound.every(x=>Number.isFinite(x)&&Math.abs(x)<1));
  for(const array of [t,sound])checkWav(await wav(array).arrayBuffer(),array.length);
  const zip=await makeZip([{path:'test.mid',data:mid},{path:'test.wav',data:wav(t)}]);
  assert.ok(zip.size>mid.length+65536);
}
const silent=get(new Float32Array(44100*5));
assert.deepEqual(entries(silent,120),[]);
assert.equal(relatives(silent,0,.5,2),null);
assert.equal(inspect(silent,4.95,120).beats.length,1);
console.log('OK · demo, harmony, drop contrast, repeats, motion, MIDI, 3 tables, audio, ZIP, silence and short tail');

import {hook,soften} from '../docs/hook.js';
import {score} from '../docs/blackout.js';
import {solo} from '../docs/drop-sound.js';
const report=hook(ix,a);
assert.equal(report.cuts.length,4);
assert.equal(report.best.j,0);
assert.equal(report.best.i,2);
assert.ok(report.best.balance>.9);
assert.ok(report.cuts.every(q=>q.cc.length===256&&q.dynamic));
assert.equal(hook(silent,inspect(silent,4.95,120)).cuts[0].active,false);
const original=solo(4,true),locked=solo(4,false);
assert.ok(locked.some((x,i)=>Math.abs(x-original[i])>.01));
assert.ok(locked.slice(-8000).every(x=>x===0));
const section=samples.slice(Math.round(44100*ex.start),Math.round(44100*ex.start)+original.length);
const edit=soften(section,44100,report.cuts[0],60/132);
assert.ok(edit.every(x=>Number.isFinite(x)&&Math.abs(x)<=1));
assert.ok(edit.some((x,i)=>Math.abs(x-section[i])>.001));
const {map}=analyze([samples],44100,()=>{},true);
const input={...map,bpm:132};
const scene=score(input);
assert.deepEqual(scene,score(input));
assert.ok(new Set(scene.events.map(e=>e.kind)).size>=2);
assert.ok(scene.events.every(e=>e.signature.every(Number.isFinite)&&e.b>=0));
console.log('OK · hook pair, quiet ending, bass isolation, mix edit, reproducible Ride geometry',scene.events.length,'objects');
