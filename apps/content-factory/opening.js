// FENIX startup. The host supplies the final mark, wordmark, tagline and screen.
'use strict';
(() => {
function fenixOpening({mark,word,tag,screen,still,onFinish}) {
 const canvas=document.createElement('canvas'),g=canvas.getContext('2d'),pi=Math.PI;
 if(!g){onFinish();return null;}
 canvas.style.cssText='position:fixed;mix-blend-mode:screen;inset:0;width:100%;height:100%;z-index:2147483646;pointer-events:none';
 canvas.className="fenix-opening";
 canvas.setAttribute('aria-hidden','true');
 const clamp=x=>Math.max(0,Math.min(1,x)),ease=x=>(x=clamp(x),x*x*(3-2*x)), lerp=(a,b,p)=>a+(b-a)*p;
 let seed=26; const rand=()=> (seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296;
 const dust=Array.from({length:680},()=>[rand()*pi*2,rand(),rand(),rand(),rand()]);
 const grid=Float32Array.from({length:65536},rand);
 function noise(x,y){
  let X=Math.floor(x),Y=Math.floor(y),a=X&255,b=(X+1)&255,c=(Y&255)<<8,d=((Y+1)&255)<<8;
  return lerp(lerp(grid[c+a],grid[c+b],ease(x-X)),lerp(grid[d+a],grid[d+b],ease(x-X)),ease(y-Y))
 }
 const flame=document.createElement('canvas');flame.width=400;flame.height=320;
 const f=flame.getContext('2d'),pixels=f.createImageData(400,320);
 function fire(t,open){
  const age=t-.34,r=1.44*(1-Math.exp(-Math.max(0,age)*4)),amp=ease(age/.09)*(1-ease((age-.12)/.69)),burn=ease((t-.33)/.25)*(1-ease((t-1.08)/.7));
  for(let j=0,k=0;j<320;j++)for(let i=0;i<400;i++,k+=4){
   let x=(i-200)/100,y=(j-166)/100,u=Math.abs(x),h=-y;
   let d=Math.sqrt(x*x+y*y),m=noise(x*3+11,y*3+t*3.6),n=noise(x*6+m*3,y*5+t*5)+.5*noise(x*14,y*10+t*8)+.25*noise(x*28,y*23+t*12)-.87;
   let v=amp*(1.35-Math.abs(d-r+.39*n+.16*(m-.5))*3.7+n*.94);
   let q=u/(.14+.86*open),a=h-.76*q*q+.17;
   if(q<1.33 && h>-.38) v=Math.max(v,burn*(.95-Math.abs(a-.28*n)*2.5+n*.97-Math.max(0,q-.88)*3.5-Math.max(0,.34-q)*3));
   v=Math.max(0,v);let hot=clamp(v*1.18),mid=clamp((v-.21)*1.05),low=clamp((v-.77)*1.45);
   let mix=ease(.5+3*x+.68*n);pixels.data[k]=255*lerp(hot,low,mix);pixels.data[k+1]=255*mid*lerp(.82,1,mix);pixels.data[k+2]=255*lerp(low,hot,mix);pixels.data[k+3]=255*clamp(v*1.45)
  }
  f.putImageData(pixels,0,0);g.drawImage(flame,-2,-1.66,4,3.2)
 }
 function halo(x,y,w,h,color,alpha){
  if(alpha<=0)return;g.save();g.translate(x,y);g.scale(w,h);g.globalAlpha*=clamp(alpha);
  let c=g.createRadialGradient(0,0,0,0,0,1);c.addColorStop(0,color);c.addColorStop(1,'transparent');g.fillStyle=c;g.fillRect(-1,-1,2,2);g.restore()
 }
 // Three separately hinged primaries on either side. Project the swept profiles into screen space.
 function feathers(t){
  for(let side of [-1,1])for(let i=2;i>=0;i--){
   let a=ease((t-.29-i*.064)/.71),swing=(1-a)*(1.26+i*.11),pitch=(1-a)*(.48+i*.2);
   function point(x,y){
    let X=x*Math.cos(pitch)+y*Math.sin(pitch),Y=y*Math.cos(pitch)-x*Math.sin(pitch),z=X*Math.sin(swing);
    return [side*X*Math.cos(swing)/(1-z*.32),Y/(1-z*.32)]
   }
   g.save();g.beginPath();g.moveTo(...point(.015,.29+i*.115));
   g.bezierCurveTo(...point(.1,-.46+i*.29),...point(.68,-.29+i*.29),...point([.62,.77,.76][i],[-.79,-.4,-.09][i]));
   g.bezierCurveTo(...point(.98,-.11+i*.3),...point(.22,-.13+i*.23),...point(.015,.29+i*.115));
   const c=g.createLinearGradient(0,0,...point(.75,-.3));[ '#fff',side<0?'#ffb52d':'#61dfff',side<0?'#b73103':'#0748bd',side<0?'#ff8120':'#22bbff'].forEach((col,k)=>c.addColorStop(k/3,col));
   g.fillStyle=c;g.fill();g.strokeStyle=side<0?'#ffdf80':'#b9fbff';g.lineWidth=.004;g.stroke();g.restore()
  }
 }
 function frame(t){
  let W=innerWidth,H=innerHeight,D=Math.min(devicePixelRatio,2);
  if(canvas.width!==Math.round(W*D)||canvas.height!==Math.round(H*D)){canvas.width=Math.round(W*D);canvas.height=Math.round(H*D)}
  g.setTransform(D,0,0,D,0,0);g.clearRect(0,0,W,H);
  let box=mark.getBoundingClientRect(),p=ease((t-1.64)/.89),x=lerp(W*.5,box.left+box.width/2,p),y=lerp(H*.51,box.top+box.height/2,p)-H*.084*Math.sin(pi*p);
  let size=Math.min(W*.68,H*.62),s=lerp(size*(1+.08*Math.exp(-Math.max(0,t-.44)*5)),box.width,p);
  screen.style.opacity=ease((t-1.78)/.76);mark.style.opacity=0;word.style.clipPath='inset(0 '+100*(1-ease((t-2.5)/.65))+'% 0 0)';if(tag)tag.style.opacity=ease((t-2.98)/.42);
  g.save();g.translate(x,y);g.scale(s/2,s/2);g.globalCompositeOperation='lighter';
  let open=ease((t-.32)/.79),fade=ease((t-.73)/.48),blast=Math.exp(-Math.abs(t-.43)*10);
  if(t<1.8&&t>.34)fire(t,open);
  if(t<1.22){g.globalAlpha=ease((t-.29)/.22)*(1-fade);feathers(t);g.globalAlpha=1}
  if(t<1.21){g.save();g.beginPath();g.moveTo(-.28,-.72);g.lineTo(.25,-.72);g.lineTo(.25,-.51);g.lineTo(.08,-.34);g.lineTo(.01,.06);g.lineTo(-.16,-.35);g.closePath();g.clip();g.globalAlpha=ease((t-.39)/.32)*(1-fade);g.drawImage(still,-1,-1,2,2);g.restore()}
  g.globalCompositeOperation='screen';g.globalAlpha=fade;g.drawImage(still,-1,-1,2,2);g.globalAlpha=1;g.globalCompositeOperation='lighter';
  for(let side of [-1,1])halo(side*.58,-.2,.87,1.12,side<0?'#ff5107':'#057bff',.21*ease(t/.5)*(1-ease((t-1.12)/.65)));
  if(t<2.1)for(const [angle,speed,time,life,sz] of dust){
   let age=t-.33-time*.21,opacity=(1-age/(.5+life*1.05));if(age<0||opacity<=0)continue;
   let r=(.35+speed*2.6)*(1-Math.exp(-age*3.1)),xx=Math.cos(angle)*r,yy=Math.sin(angle)*r*.83+.39*age*age-.33*age;
   g.globalAlpha=clamp(opacity*1.6);g.strokeStyle=xx<0?(sz>.78?'#ffdf92':'#ff690e'):(sz>.78?'#cdfcff':'#229bff');g.lineWidth=.002+sz*.007;
   g.beginPath();g.moveTo(xx,yy);g.lineTo(xx*(1-.08*opacity**3),yy*(1-.08*opacity**3)-.006);g.stroke()
  }
  g.globalAlpha=1;let hot=blast+.42*ease(t/.34)*(1-ease((t-.37)/.45));
  halo(0,0,.11+.41*blast,.14+.47*blast,'#ffce79',hot);halo(0,0,.045+blast*.29,.04+blast*.29,'white',hot*1.4);halo(0,0,1.85,.021,'#fff4d7',hot);
  g.restore()
 }

 let raf, begin, stopped=false;
 function stop(){
  if(stopped)return;
  stopped=true;
  cancelAnimationFrame(raf);
  canvas.remove();
 }
 function tick(now){
  if(stopped)return;
  begin??=now;
  const t=(now-begin)/1000;
  if(t>=3.45)return onFinish();
  try {frame(t)} catch {onFinish();return}
  raf=requestAnimationFrame(tick)
 }
 document.body.append(canvas);
 raf=requestAnimationFrame(tick);
 return stop;
}

// The existing mark remains in the sidebar when the animation finishes.
// Keep the normal app visible if the mark, the decoder or canvas is unavailable.
const screen=document.querySelector('#app');
const mark=screen?.querySelector('.brand-tile');
const word=screen?.querySelector('.brand-name');
const tag=screen?.querySelector('.fenix-tag');
if(!screen||!mark||!word||window.fenixOpeningDone)return;
const motion=matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
const still=mark.querySelector('img');
if(!still)return;
function open(){
 if(document.hidden||motion.matches||!mark.offsetWidth||document.querySelector('dialog[open]')){
  window.fenixOpeningDone=Promise.resolve();
  return;
 }
 const prior=[screen,mark,tag].filter(Boolean).map(el=>[el,'opacity',el.style.opacity]);
 prior.push([word,'clip-path',word.style.clipPath]);
 const wasInert=screen.inert;
 const listeners=new AbortController();
 const opts={signal:listeners.signal,capture:true};
 let cancel,finished=false,guard;
 let complete;
 window.fenixOpeningDone=new Promise(resolve=>{complete=resolve});
 function finish(){
  if(finished)return;
  finished=true;
  clearTimeout(guard);
  cancel?.();
  listeners.abort();
  for(const [node,name,value] of prior){
   if(value)node.style.setProperty(name,value);else node.style.removeProperty(name);
  }
  screen.inert=wasInert;
  complete();
 }
 function skip(e){
  if(e.cancelable)e.preventDefault();
  e.stopPropagation();
  finish();
 }
 screen.inert=true;
 screen.style.opacity='0';
 document.addEventListener('keydown',skip,opts);
 document.addEventListener('pointerdown',skip,opts);
 document.addEventListener('visibilitychange',finish,opts);
 window.addEventListener('pagehide',finish,opts);
 motion.addEventListener('change',finish,opts);
 guard=setTimeout(finish,700);
 Promise.resolve().then(()=>still.decode()).then(()=>{
  if(finished)return;
  if(!still.naturalWidth||document.hidden||motion.matches)return finish();
  clearTimeout(guard);
  guard=setTimeout(finish,3850);
  cancel=fenixOpening({mark,word,tag,screen,still,onFinish:finish});
 }).catch(finish);
}
open();
})();
