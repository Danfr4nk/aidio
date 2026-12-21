// Native PCM/IEEE-float WAV parsing. Other files use browser Web Audio decode.
export function decodeWave(buffer){
 const d=new DataView(buffer),str=(p,n)=>String.fromCharCode(...new Uint8Array(buffer,p,n));
 if(buffer.byteLength<12||str(0,4)!=='RIFF'||str(8,4)!=='WAVE')return null;
 let f=null,data=null;
 for(let p=12;p+8<=buffer.byteLength;){const id=str(p,4),size=d.getUint32(p+4,true),a=p+8;if(a+size>buffer.byteLength)throw Error('Truncated WAV chunk');
  if(id==='fmt '&&size>=16){let format=d.getUint16(a,true);if(format===65534&&size>=40)format=d.getUint16(a+24,true);f={format,channels:d.getUint16(a+2,true),sr:d.getUint32(a+4,true),align:d.getUint16(a+12,true),bits:d.getUint16(a+14,true)}}
  if(id==='data')data={a,size};p=a+size+(size%2);
 }
 if(!f||!data)throw Error('WAV is missing fmt/data chunks');
 if(!([1,3].includes(f.format)))return null;
 if(f.channels<1||f.channels>8||f.sr<8000||f.sr>192000||![8,16,24,32,64].includes(f.bits)||f.align!==f.bits/8*f.channels)throw Error('Unsupported WAV format');
 if((f.format===3&&![32,64].includes(f.bits))||(f.format===1&&f.bits===64))throw Error('Unsupported WAV sample encoding');
 const count=Math.floor(data.size/f.align);if(count<1||count/f.sr>600||count*f.channels>100000000)throw Error('Decoded WAV exceeds the analysis limits');
 const channels=Array.from({length:f.channels},()=>new Float32Array(count));
 for(let i=0;i<count;i++)for(let c=0;c<f.channels;c++){const p=data.a+i*f.align+c*f.bits/8;let x;if(f.format===3)x=f.bits===32?d.getFloat32(p,true):d.getFloat64(p,true);else if(f.bits===8)x=(d.getUint8(p)-128)/128;else if(f.bits===16)x=d.getInt16(p,true)/32768;else if(f.bits===24){const a=d.getUint8(p)|(d.getUint8(p+1)<<8)|(d.getUint8(p+2)<<16);x=(a&0x800000?a-0x1000000:a)/8388608}else x=d.getInt32(p,true)/2147483648;channels[c][i]=x}
 return {channels,sr:f.sr,codec:f.format===3?'wav-float':'wav-pcm-'+f.bits,decode_method:'native PCM WAV, no resampling'};
}
export async function decodeFile(buffer){
 const wav=decodeWave(buffer);if(wav)return wav;
 const Audio=globalThis.AudioContext||globalThis.webkitAudioContext;if(!Audio)throw Error('Web Audio is not available in this browser');
 const context=new Audio();try{const b=await context.decodeAudioData(buffer);if(b.duration>600||b.numberOfChannels>8||b.length*b.numberOfChannels>100000000)throw Error('Decoded audio exceeds the analysis limits');
 return {sr:b.sampleRate,channels:Array.from({length:b.numberOfChannels},(_,i)=>new Float32Array(b.getChannelData(i))),codec:'browser-decoded',decode_method:'Web Audio decode; source rate may differ from analysis rate'};
 }finally{await context.close().catch(()=>{})}
}
export function demoWave(){
 const sr=24000,n=sr*8,buffer=new ArrayBuffer(44+n*2),d=new DataView(buffer);const set=(p,s)=>Array.from(s).forEach((x,i)=>d.setUint8(p+i,x.charCodeAt(0)));
 set(0,'RIFF');d.setUint32(4,36+n*2,true);set(8,'WAVE');set(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,sr,true);d.setUint32(28,sr*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);set(36,'data');d.setUint32(40,n*2,true);
 for(let i=0;i<n;i++){let t=i/sr,gate=t%(.5)<.38?1:0,env=Math.exp(-(t%.5)*7),x=(.36*(1+.6*Math.sin(2*Math.PI*3*t))*Math.sin(2*Math.PI*110*t)+.12*Math.sin(2*Math.PI*330*t))*gate+.18*Math.sin(2*Math.PI*55*t)*env;d.setInt16(44+2*i,Math.round(x*32767),true)}
 return buffer;
}
