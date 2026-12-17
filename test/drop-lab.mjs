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
