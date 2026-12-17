// A fixed score in world space. Time sets camera depth only.
// Shapes are built from log-frequency slices, never from the render clock.
import {clamp} from './drop-engine.js';
const {sin,cos,PI,abs,max,min,pow}=Math, tau=2*PI,unit=v=>clamp(v,0,1);
const power=Array.from({length:256},(_,i)=>10**((i-255)*.96/25.5));
const colors=[['#fafafa','#c7c7c7','#fff'],['#ceffce','#8bfaff','#d7b4ff'],['#fff2c8','#ff996d','#ffeadf']];
const rand=i=>{let v=sin(i*78.233+8.37)*43758.545;return v-Math.floor(v)};
const forms=['Shell','Petals','Shard','Cloud'];
export function score(data){
  const {volume,lab,step,bpm}=data,beat=60/bpm;
  const n=Math.floor(volume.length/96),stride=max(2,Math.round(.12/step));
  let last=-Infinity;
  const events=[],path=[];
  for(let i=0;i<n;i+=stride){
    let energy=-Infinity,at=i;
    for(let j=i;j<min(n,i+stride);j++){
      const m=max(lab[j*4+1],lab[j*4+2],lab[j*4+3]);
      if(m>energy){energy=m;at=j}
    }
    const sub=unit((lab[4*i]+57)/42);
    path.push({b:i*step/beat,sub,body:unit((lab[4*i+1]+56)/43)});
    if(energy< -60)continue;
    let sum=0,mid=0,centroid=0,texture=0,peak=0;
    const profile=[];
    for(let k=26;k<94;k++){
      const val=power[volume[at*96+k]];
      sum+=val;centroid+=k*val;peak=max(peak,val);
      if(k<76)mid+=val;
      if(k%4===2)profile.push(0);
      profile[profile.length-1]+=val;
    }
    const b=at*step/beat,bright=unit((centroid/sum-28)/49);
    const air=1-mid/sum,noise=unit(1-peak/sum);
    const prev=max(0,at-stride);
    for(let k=26;k<94;k++)texture+=abs(volume[at*96+k]-volume[prev*96+k])/68/255;
    const attack=unit((energy-max(-65,...[1,2,3].map(k=>lab[prev*4+k])))/18);
    // Keep stronger onsets between sustained objects. No beat-clock spawning.
    if(b-last<.46||(b-last<1.25&&attack<.23&&texture<.105))continue;
    last=b;
    const kind=air>.28||noise>.91?3:attack>.63||texture>.18?2:noise>.65||bright>.43?1:0;
    const size=unit((energy+62)/47);
    const signature=profile.map(x=>Math.sqrt(x/sum));
    const angle=bright*3.9+noise*2.1+signature[4]*4;
    events.push({b,kind,size,bright,noise,air,attack,angle,signature,side:events.length%2?1:-1});
  }
  return {events,path,stride:stride*step/beat};
}
export function blackout(canvas){
  const c=canvas.getContext('2d',{alpha:false});
  let old,world;
  const sprites=new Map();
  return (data,t,o)=>{
    if(data!==old){world=score(data);old=data;sprites.clear()}
    const w=canvas.width,h=canvas.height,s=min(w,h),beat=t*data.bpm/60;
    const portrait=h>w,scale=s*(portrait?1.08:1.45)*o.zoom;
    const X=w*.5-o.x*w,Y=h*(portrait?.45:.49)+o.y*h;
    const pal=colors[o.palette%colors.length];
    c.globalAlpha=1;c.fillStyle='#000';c.fillRect(0,0,w,h);
    c.lineJoin='round';c.lineCap='round';
    const {path,events,stride}=world;
    // The low register forms a continuous bed of curves. The camera
    // moves through it at one depth unit per beat.
    const from=max(0,Math.floor((beat-3)/stride)),to=min(path.length,Math.ceil((beat+17)/stride));
    c.strokeStyle=pal[1];c.lineWidth=max(.65,s/1100);
    for(let j=-26;j<=26;j++){
      c.beginPath();
      for(let k=to-1;k>=from;k--){
        const a=path[k],z=3.55+a.b-beat;if(z<=.65)continue;
        const f=scale/z,x=j*.135;
        const y=1.58+.035*abs(j)-a.sub*(.28+.54*(.5+.5*cos(x*2.9+a.b*.41)))-.1*a.body*cos(4*x-a.b*2);
        c.lineTo(X+f*(x+.14*sin(a.b*.53)),Y+f*y);
      }
      c.globalAlpha=.05+.38*(1-abs(j)/27);c.stroke();
    }
    const yaw=o.free?.7+o.x:.25;
    for(const key of sprites.keys())if(key.b<beat-3||key.b>beat+15)sprites.delete(key);
    let nearest,dist=Infinity;
    for(let k=events.length-1;k>=0;k--){
      const e=events[k],q=e.b-beat;
      if(q>15)continue;
      if(q< -3)break;
      if(abs(q)<dist){nearest=e;dist=abs(q)}
      const z=3.55+q, f=scale/z;
      const side=e.side,off=portrait?.79:1.34;
      const cx=X+f*(side*(off+.22*cos(e.angle))+.2*sin(.46*e.b));
      const cy=Y+f*(.34-e.bright*1.45+.37*sin(e.b*1.7));
      const radius=f*(.36+.54*e.size)*(.86+.22*e.noise);
      if(cx+radius*1.8<0||cx-radius*1.8>w||cy-radius*2>h||cy+radius*2<0)continue;
      const alpha=unit((15-q)/12)*unit((z-.55)/1.65)*(.32+.68*e.size);
      const col=pal[e.kind===3?2:e.kind%2];
      c.save();c.translate(cx,cy);c.rotate(side*(e.angle+.16*o.x));
      const key=[col,yaw,portrait].join();
      let sprite=sprites.get(e);
      if(!sprite||sprite.key!==key){
        const tile=document.createElement('canvas');
        tile.width=tile.height=portrait?640:832;
        makeSprite(tile.getContext('2d'),e,col,yaw,tile.width,portrait);
        sprite={key,tile};sprites.set(e,sprite);
      }
      c.globalAlpha=alpha;c.drawImage(sprite.tile,-2*radius,-2*radius,4*radius,4*radius);
      c.restore();
    }
    c.globalAlpha=1;
    return nearest&&dist<1.6?forms[nearest.kind]+' · '+['tonal','layered','sharp attack','diffuse'][nearest.kind]:'Space';
  }
}
function makeSprite(c,e,col,yaw,width,portrait){
      c.translate(width/2,width/2);
      const r=width/4,alpha=1,s=width*1.38;
      const detail=portrait?35:42;
      c.fillStyle=c.strokeStyle=col;
      if(e.kind===3){
        const count=detail*17;
        for(let i=0;i<count;i++){
          const a=i*2.39996,u=rand(i+5),g=r*(.22+u**2*1.13);
          const x=g*cos(a),y=g*sin(a)*(.24+e.air)+.23*r*sin(a*4+e.angle);
          const l=max(1,r*(.003+.014*rand(i+35)));
          c.globalAlpha=alpha*(.25+.75*rand(i+115));
          c.fillRect(x,y,l,l)
        }
      }else if(e.kind===2){
        for(let j=0;j<detail;j++){
          const a=j/detail*tau,g=e.signature[j%17],l=r*(.42+g+.8*rand(j+4)*e.attack);
          c.beginPath();c.moveTo(-r*.22,r*.1);c.lineTo(cos(a)*l,sin(a)*l*.8);
          c.lineTo(cos(a+.32)*r*.57,sin(a+.32)*r*.63);c.closePath();
          c.globalAlpha=alpha*(.03+.32*rand(j));c.fill();
          c.lineWidth=max(.6,s*.0009);c.globalAlpha=.64*alpha;c.stroke()
        }
      }else{
        // Rotated latitude rings of a deformed sphere, projected in depth.
        const lobes=e.kind===1?3+Math.round(e.bright*7):2;
        const twist=e.noise*2.9+e.signature[2]*3;
        const ry=yaw+e.bright,sy=sin(ry),cy=cos(ry);
        const count=detail*2,steps=96;
        for(let j=0;j<=count;j++){
          const a=(j/count-.5)*PI,v=sin(a),u=cos(a);
          c.beginPath();
          for(let m=0;m<=steps;m++){
            const p=m/steps*tau;
            const ripple=sin(lobes*p+twist*v+e.angle);
            const R=u*(1+(.1+e.noise*.22)*ripple+.09*cos(3*p-5*v)+.19*e.signature[Math.floor(m/steps*16)]);
            const x=R*cos(p),d=R*sin(p),y=v*(.65+e.bright*.84)+u*.17*sin(p*3+v*4);
            const perspective=1/max(.54,1+.23*(d*cy+x*sy));
            c.lineTo(r*(x*cy-d*sy)*perspective,r*y*perspective)
          }
          c.closePath();
          c.globalAlpha=alpha*.86;c.fillStyle='#000';c.fill();
          c.lineWidth=max(.6,s*(.00085+.00055*u));
          c.globalAlpha=alpha*(.34+.66*pow(cos(a*2+e.angle),4));c.stroke()
        }
      }
}
