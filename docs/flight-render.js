// Perspective projection in camera space. The same transport time yields
// the same geometry on pause, scrub and replay. No microphone or clock input.
import {clamp,seq} from './drop-engine.js';
const tau=Math.PI*2, {sin,cos}=Math;
const palettes=[
  ['#77f9ff','#677bff','#fa51cd','#f8ffa1','#080827','#331263'],
  ['#ffd873','#fa4a19','#ff238b','#d6faff','#160622','#731e30'],
  ['#cfff42','#00d3ae','#5e9dff','#f9fff1','#021416','#004245'],
  ['#ffe5ff','#b697ff','#fffaff','#ff8c47','#101226','#4a4563']
];
const mod=(a,b)=>((a%b)+b)%b;
const unit=x=>clamp(x,0,1);
function rand(i){return mod(43758.5453*sin(i*43.372+9.55),1);}
const stars=seq(720,i=>[rand(i),rand(i+800),rand(i+1600)]);
export function renderer(canvas){
  const c=canvas.getContext('2d',{alpha:false});
  let W,H,S,X,Y,P,ct,st,cp,sp,zoom,ts,sec,beat,v,sub,body,mid,air,sky,skyID,pulse,burst,flt,offset;
  function line(pts,color,alpha,w=1,fill=false){
    if(alpha<.004||!pts.length)return;
    c.beginPath();let fresh=true;
    for(const p of pts){
      if(!p){fresh=true;continue;}
      if(fresh)c.moveTo(p[0],p[1]);else c.lineTo(p[0],p[1]);
      fresh=false;
    }
    c.globalAlpha=unit(alpha);
    if(fill){c.fillStyle=color;c.fill();}
    else{c.strokeStyle=color;c.lineWidth=w*S/900;c.stroke();}
  }
  function glow(x,y,size,col,alpha){
    if(size<=0)return;
    const g=c.createRadialGradient(x,y,0,x,y,size);
    g.addColorStop(0,col);g.addColorStop(1,col+'00');
    c.globalAlpha=unit(alpha);c.fillStyle=g;c.fillRect(x-size,y-size,2*size,2*size);
  }
  function point(x,y,z){
    x-=offset;
    const u=x*ct-z*st,d=z*ct+x*st;
    const h=y*cp-d*sp,dist=d*cp+y*sp;
    if(dist<.22)return null;
    const k=S*zoom/dist;
    return [X+u*k,Y-h*k];
  }
  function field(t,i){
    if(t<0||t>=v.duration)return 0;
    const f=t/v.step,j=Math.floor(f),a=f-j;
    const m=j*96+clamp(Math.round(i),0,95);
    return unit(((v.volume[m]||0)*(1-a)+(v.volume[m+96]||0)*a-55)/175);
  }
  function band(t,i){
    if(t<0||t>=v.duration)return 0;
    const f=t/v.step,j=Math.floor(f),a=f-j;
    const x=v.lab[j*4+i]??-100,y=v.lab[j*4+4+i]??x;
    return unit((x+(y-x)*a+56)/46);
  }
  function background(scene){
    const id=[W,H,P[0],scene].join();
    if(id!==skyID){
      skyID=id;sky=document.createElement('canvas');sky.width=W;sky.height=H;
      const b=sky.getContext('2d'),g=b.createLinearGradient(0,0,0,H);
      g.addColorStop(0,'#02030b');g.addColorStop(.34,P[4]);g.addColorStop(.53,scene===0?P[5]:P[4]);g.addColorStop(1,'#03030e');
      b.fillStyle=g;b.fillRect(0,0,W,H);
      for(const [x,y,r] of stars){
        b.fillStyle=r>.8?P[0]:P[3];b.globalAlpha=.09+r**3*.55;
        b.fillRect(x*W,y*H,.35+r*S/1000,.35+r*S/1000);
      }
    }
    c.globalAlpha=1;c.drawImage(sky,0,0);
  }
  function ring(x,y,z,r,color,alpha,width,tilt=0){
    const pts=[];
    for(let i=0;i<=90;i++){
      const a=i*tau/90;
      pts.push(point(x+r*cos(a),y+r*sin(a)*cos(tilt),z+r*sin(a)*sin(tilt)));
    }
    line(pts,color,alpha,width);
  }
  function eclipse(){
    const p=point(0,6,39);
    if(!p)return;
    const [x,y]=p,R=S*zoom*(.105+.009*sub);
    glow(x,y,3.2*R,P[2],.44+.22*mid);
    glow(x,y,1.55*R,P[3],.62);
    c.globalAlpha=1;c.fillStyle='#080724';c.beginPath();c.arc(x,y,R,0,tau);c.fill();
    c.save();c.clip();
    const g=c.createLinearGradient(x,y-R,x,y+R);
    g.addColorStop(0,P[3]);g.addColorStop(.47,P[2]);g.addColorStop(1,P[1]);
    c.fillStyle=g;
    for(let j=0;j<28;j++)c.fillRect(x-R,y-R+2*j*R/28,2*R,2*R/28*(1-(j/29)**1.9));
    c.restore();
    const flare=[];
    for(let i=0;i<=128;i++){
      const a=tau*i/128,rad=R*(1.05+.32*field(sec,Math.abs(64-i)*1.45)**2);
      flare.push([x+rad*cos(a),y+rad*sin(a)]);
    }
    line(flare,P[3],.8,1.15);
  }
  function gates(){
    for(const ref of v.gates){
      const d=(ref-sec)/beat,z=.3+d*2.3;
      if(z<.32||z>40)continue;
      const x=1.4*sin(ref*.52),alpha=unit((42-z)/20);
      for(let j=0;j<4;j++)ring(x,0,z+j*.14,3.3+j*.12,P[j===0?3:2],alpha*(1-j*.2),j===0?4:1.8);
      for(let j=0;j<32;j++){
        const a=j*tau/32+ts*.08;
        line([point(x+3.75*cos(a),3.75*sin(a),z),point(x+4.1*cos(a),4.1*sin(a),z)],P[3],alpha,2);
      }
    }
  }
  function rift(){
    eclipse();gates();
    const density=flt?5:7,N=density*16;
    let prev=null;
    for(let j=N;j>=0;j--){
      const q=Math.floor(ts*density)+j;
      const t=q/density*beat,z=1.2+(q/density-ts)*2.3;
      const bend=1.4*sin(t*.52),bass=band(t,0),d=unit(1-z/40);
      const row=[];
      for(let i=-44;i<=44;i++){
        const f=Math.abs(i)/44,k=i<0?1:0;
        const energy=field(t,Math.min(95,(f**.84)*94+k));
        const x=bend+Math.sign(i)*(f*14);
        const lift=unit((f-.075)*7);
        const y=-1.36-.35*bass+lift*(.22+f*(1.8+sin(t*.9+f*8))+(energy**2)*(4.5+2.3*bass)+.35*sin(t*3+i*.47));
        row.push(point(x,y,z));
      }
      const opacity=.06+.88*d**1.5;
      const last=row.at(-1),first=row[0];
      if(first&&last)line([...row,[last[0],H*3],[first[0],H*3]],'#050719',.64*d,1,true);
      const tone=q%density===0?P[3]:P[1];
      line(row.slice(0,42),q%density?P[0]:tone,opacity*(.52+bass*.5),1.15);
      line(row.slice(47),q%density?P[2]:tone,opacity*(.62+bass*.4),1.15);
      line(row.slice(41,48),tone,opacity*(q%density?.27:.95),q%density?1:2);
      if(prev)for(let i=0;i<89;i+=2){
        const rail=i===40||i===48;
        line([prev[i],row[i]],rail?P[3]:i<44?P[1]:P[2],opacity*(rail?1:.34),rail?2.2:1);
      }
      prev=row;
    }
  }
  function tunnel(){
    const p=point(0,0,36)||[X,Y];
    glow(p[0],p[1],S*.25,P[2],.45);
    c.globalCompositeOperation='lighter';
    let prev=null;
    for(let j=86;j>=0;j--){
      const q=Math.floor(ts*6)+j,t=q*beat/6,z=1+(q/6-ts)*2.3;
      const centerX=1.4*sin(t*.52),centerY=.65*cos(t*.72);
      const row=[],d=unit(1-z/35);
      const lo=band(t,0);
      for(let i=0;i<=96;i++){
        const a=i/96*tau+t*.63;
        const e=field(t,Math.abs(i-48)*1.97);
        const rad=3.95-.95*lo-1.35*e**2+.31*sin(5*a-t*.7);
        row.push(point(centerX+cos(a)*rad,centerY+sin(a)*rad,z));
      }
      const col=q%6===0?P[3]:P[Math.floor(mod(q,36)/12)];
      line(row,col,(.14+.76*d*d)*(q%6===0?1:.62),q%6===0?2.5:1.4);
      if(prev)for(let i=0;i<96;i+=4)line([prev[i],row[i]],P[i%3],.08+.43*d*d,1);
      prev=row;
    }
    gates();
    c.globalCompositeOperation='source-over';
  }
  function orbit(){
    const p=point(0,0,7)||[X,Y];
    glow(p[0],p[1],S*.5*zoom,P[1],.45);
    const stars3=[];
    for(let j=0;j<54;j++){
      const phi=(j/53-.5)*Math.PI,depth=cos(phi),t=sec+(j-27)*beat/10;
      const row=[];
      for(let i=0;i<=96;i++){
        const lon=tau*i/96+sec*.34+phi*.56;
        const val=field(t,Math.abs(48-i)*1.97);
        const radius=1.78+.25*sub+val*val*(1.8+.5*sin(phi*6+sec));
        const x=radius*depth*sin(lon),y=radius*sin(phi),z=7+radius*depth*cos(lon);
        row.push(point(x*.91-y*.42,x*.42+y*.91,z));
      }
      stars3.push({row,j});
    }
    c.globalCompositeOperation='lighter';
    for(const {row,j} of stars3){
      line(row,P[j>30?0:j>19?1:2],.48+body*.16,1.1);
      if(j===27)line(row,P[3],1,3);
    }
    for(let j=0;j<6;j++)ring(0,0,7,3.2+j*.12+.13*air,P[j%3],.5,1.3,1.22+.22*sin(sec*.67+j*.1));
    for(let i=0;i<140;i++){
      const angle=tau*rand(i)+sec*(.18+rand(i)*.15),r=3.95+rand(2*i)*1.5;
      const p=point(cos(angle)*r,sin(angle)*r*.28+.27*sin(sec+i),7+r*sin(angle));
      if(p){c.fillStyle=P[i%3];c.globalAlpha=.68;c.fillRect(p[0],p[1],2.4,2.4);}
    }
    c.globalCompositeOperation='source-over';
  }
  function dust(){
    c.globalCompositeOperation='lighter';
    for(let j=0;j<(flt?130:260);j++){
      const [a,b,g]=stars[j];
      const angle=tau*a,dist=1.1+6*b;
      const z=mod(24*g-ts*2.3,24)+.4;
      const x=cos(angle)*dist,y=sin(angle)*dist;
      const v=point(x,y,z),w=point(x,y,z+.023+.14*air**3+.8*burst);
      if(v&&w)line([v,w],P[j%4],(.14+air*.3+burst*.4)*unit(1-z/25),1.3);
    }
    if(burst>.01){
      glow(X,Y,S*.63,P[2],.2*burst);
      for(let i=0;i<3;i++)ring(0,0,6,1+(1-burst)*6+i*.12,P[3-i],burst*.64,2);
    }
    c.globalCompositeOperation='source-over';c.globalAlpha=1;
  }
  return function draw(source,time,opts){
    v=source;sec=time;beat=60/v.bpm;ts=time/beat;
    W=canvas.width;H=canvas.height;S=Math.min(W,H);X=W*.5;Y=H*(opts.scene===0?.47:.5);
    P=palettes[opts.palette%palettes.length];flt=W<850;
    sub=band(time,0);body=band(time,1);mid=band(time,2);air=band(time,3);
    pulse=Math.max(0,sub-band(time-.095,0));
    burst=0;
    for(const s of v.gates)if(sec>=s)burst=Math.max(burst,Math.exp(-(sec-s)*4));
    offset=opts.scene===2 || opts.free?0:1.4*sin(sec*.52);
    const focus=opts.scene===2?.87:1;
    zoom=opts.zoom*focus*(1-(opts.calm?0:.08*pulse+.11*burst));
    const yaw=opts.x+(opts.free||opts.calm?0:.043*sin(time*.62));
    const pitch=opts.y+(opts.free||opts.calm?0:.028*cos(time*.56));
    ct=cos(yaw);st=sin(yaw);cp=cos(pitch);sp=sin(pitch);
    c.lineJoin='round';background(opts.scene);
    if(opts.scene===0)rift();else if(opts.scene===1)tunnel();else orbit();
    dust();
  };
}
