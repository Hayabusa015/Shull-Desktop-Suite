/* FENIX | site-independent fire renderer. No job, network or audio logic. */
(() => {
  'use strict';
  const reduce = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)');
  const quiet = () => reduce.matches || document.hidden;
  const wings = new Image();
  const source = 'fenix/wings.webp';
  if (source) wings.src = source;
  let active = null;
  const stop = () => { if(active){cancelAnimationFrame(active.frame);active.el.remove();active=null;} };
  const between=(x,l=0,h=1)=>Math.min(h,Math.max(l,x));
  const next=(seed)=>()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296;};
  // Screen-space flame envelope. A rolling pressure front leaves a hot wake.
  // Five scales of turbulence advect the rising tongues. All distances are
  // in CSS pixels, so the simulation does not multiply the work on HiDPI.
  function fireFront(g,x,y,r,h,width,rise,rand){
    const tex=document.createElement('canvas');
    const u=tex.width=Math.min(486,Math.ceil(width*.52));
    const v=tex.height=Math.min(149,Math.ceil(rise*.7));
    const ctx=tex.getContext('2d');
    if(!ctx)return ()=>{};
    const frame=ctx.createImageData(u,v),dest=frame.data;
    const nodes=Float32Array.from({length:16384},()=>rand());
    function noise(x,y){
      let i=x|0,j=y|0,a=x-i,b=y-j;
      a=a*a*(3-2*a);b=b*b*(3-2*b);
      const row=(j&127)<<7,below=((j+1)&127)<<7,k=i&127,l=(i+1)&127;
      return (nodes[row+k]*(1-a)+nodes[row+l]*a)*(1-b)+(nodes[below+k]*(1-a)+nodes[below+l]*a)*b;
    }
    const ember=[];
    for(let i=0;i<188;i++){
      const sign=i%2?1:-1,at=rand()**1.27*.88;
      const start=at*1.24+rand()**1.4*2.5;
      ember.push({sign,start,at,life:.44+rand()*1.22,speed:.06+rand()*.13,
        heat:rand(),drift:rand()*6,jump:rand()*.64+.27});
    }
    const size=width/2-r,base=y+h*.47;
    const palettes=[
      [[0,0,0],[86,7,0],[197,31,0],[247,95,3],[255,176,27],[255,231,144],[255,250,227]],
      [[0,0,0],[0,12,81],[0,54,182],[4,125,244],[23,189,255],[142,231,255],[228,251,255]]
    ].map(colors=>{
      const tone=new Uint8Array(256*3);
      for(let i=0;i<256;i++){
        const j=i/255*5.999,low=j|0;
        for(let c=0;c<3;c++)tone[3*i+c]=colors[low][c]*(low+1-j)+colors[low+1][c]*(j-low);
      }
      return tone;
    });
    const inv=width/u,dy=1.42/v;
    let last=-1;
    return function(t){
      if(t<.025||t>5.32)return;
      const front=1.04*(1-Math.exp(-t*1.86)),p=between((t-.018)*4.6);
      const envelope=p*Math.pow(between((4.62-t)/2.94),1.33);
      if(t<4.62){
        if(last<0||t-last>.030){
          last=t;dest.fill(0);
          for(let i=0;i<u;i++){
            const dx=(i+.5)*inv-width*.5,dist=Math.abs(dx);
            const s=(dist-r+8)/size;
            if(s<-.12||s>front+.083)continue;
            const col=palettes[dx>0?1:0];
            const air=128+dx*.0208, speed=t*.99;
            const edge=between((1-s)*7)*between((s+.12)*8.4)*between((front-s+.068)*5);
            const wake=Math.exp(-Math.pow((front-s)/.23,2));
            const source=between(.85+.4*noise(air*2,40+t*2));
            const height=(.32+.43*Math.max(0,Math.sin(s*3.37))+.24*wake+.18*noise(air,54+t*1.4))*(.6+.4*envelope);
            const curl=dx<0?-1:1;
            for(let j=0;j<v;j++){
              const z=1.13-j*dy;
              if(z>height*1.25||z<-.27)continue;
              const xp=air-curl*z*(1.98+.98*wake);
              const yp=62+z*4.6-speed*3.2;
              const w=noise(xp*.67,yp*.72)-.5;
              const X=xp+1.51*w+(.3+z)*.61*(noise(xp*2.67,yp*1.8)-.5);
              const Y=yp-w*.76+noise(xp*1.12+9,yp*.64)*.99;
              const f=.46*noise(X,Y)+.26*noise(X*2.01,Y*1.74+2.3)
                +.161*noise(X*4.06,Y*3.6)+.082*noise(X*9.01,Y*7.67)
                +.037*noise(X*19.4,Y*15.98);
              const hAt=z<0?-z*3.8:z/height;
              const mix=.706+1.31*(f-.51)-hAt*.92+.12*wake;
              if(mix<=0)continue;
              const k=Math.floor(255*between(mix))*3,o=(j*u+i)*4;
              dest[o]=col[k];dest[o+1]=col[k+1];dest[o+2]=col[k+2];
              dest[o+3]=255*edge*source*between(3.3*mix)*between((z+.269)*8.6)*between((1.12-z)*6);
            }
          }
          ctx.putImageData(frame,0,0);
        }
        g.save();g.globalAlpha=.69*envelope;g.imageSmoothingEnabled=true;
        g.drawImage(tex,x-width*.5,base-rise*1.13,width,rise*1.42);g.restore();
      }
      g.save();
      for(const e of ember){
        const a=t-e.start;
        if(a<0||a>e.life)continue;
        const f=a/e.life;
        const xx=r+size*(e.at+e.speed*f)+9*Math.sin(6*a+e.drift)*f;
        const yy=base-rise*(e.jump*f+.15*Math.sin(f*3)+.043*Math.sin(e.drift+4*a));
        g.globalAlpha=between(Math.sin(Math.PI*f)*(.48+e.heat*.55)*between((5.25-t)/1.55)*between((width*.496-xx)*.045));
        g.lineCap='round';g.lineWidth=.57+e.heat*1.39;
        g.strokeStyle=e.sign===1?(e.heat>.65?'#cdfbff':'#2a9cff'):(e.heat>.65?'#ffdb76':'#ff550e');
        g.beginPath();g.moveTo(x+xx*e.sign,yy);g.lineTo(x+(xx-1.12)*e.sign,yy+e.heat*e.heat*4+.75);g.stroke();
      }
      g.restore();
    };
  }
  function light(button, blast=false) {
    if (quiet()||button.matches(':disabled,[aria-disabled=true],[aria-busy=true]')) return;
    if (active?.blast&&!blast) return;
    stop();
    const rect=button.getBoundingClientRect();
    if(rect.width<25||rect.height<12) return;
    const panel=button.closest('.stage')?.getBoundingClientRect();
    const W=blast?Math.round(Math.min(panel?.width||1024,Math.max(400,rect.width*5.45),innerWidth-6)):Math.round(Math.min(920,Math.max(430,rect.width*3.9)));
    const H=blast?Math.round(Math.min(474,Math.max(310,W*.52))):Math.round(W*.6);
    const d=Math.min(devicePixelRatio,2),el=document.createElement('canvas'),g=el.getContext('2d');
    if(!g)return;
    const x=W/2,y=H*(blast?.64:.72),r=rect.width/2,h=rect.height/2;
    const left=rect.left+r-x,top=rect.top+h-y;
    el.className='fx-plume';el.setAttribute('aria-hidden','true');
    Object.assign(el.style,{width:W+'px',height:H+'px',left:left+'px',top:top+'px'});
    el.width=W*d;el.height=H*d;g.scale(d,d);
    const parent=button.closest('dialog[open]')||document.body;parent.append(el);
    const rand=next(75197),start=performance.now();
    const puffs=Array.from({length:blast?168:32},(_,i)=>{
      let side=i%2?1:-1,angle=(rand()**1.6)*1.5-.2;
      return {side,u:rand()*2-1,life:.35+rand()*.53,phase:rand(),radius:rand()**2*1.5+.3,
        vx:side*(.3+rand()*.7)*W*.7*Math.cos(angle),vy:-W*(.15+rand()*.73)*Math.sin(angle),wave:rand()*7}
    });
    let mask=null;
    const plume=blast&&W>rect.width+65?fireFront(g,x,y,r,h,W*.99,Math.min(186,Math.max(102,W*.217)),next(8349)):null;
    active={el,blast,button};
    function halo(cx,cy,rx,ry,col,opacity){
      g.save();g.translate(cx,cy);g.scale(rx,ry);g.globalAlpha=between(opacity);
      const a=g.createRadialGradient(0,0,0,0,0,1);a.addColorStop(0,col);a.addColorStop(1,'transparent');
      g.fillStyle=a;g.fillRect(-1,-1,2,2);g.restore();
    }
    function render(now){
      const t=Math.max(0,(now-start)/1000);
      if(quiet()|| (blast?t>5.32:!button.isConnected||button.matches(':disabled,[aria-disabled=true],[aria-busy=true]')))return stop();
      g.clearRect(0,0,W,H);g.globalCompositeOperation='lighter';
      const arc=blast?between(t*6.7)*Math.pow(between((3.58-t)/2.52),1.45):between(t*5);
      if(plume)plume(t);
      // Open from the two roots, revealing fine fire filaments without stretching the artwork.
      if(blast && arc>0 && wings.naturalWidth){
        const w=Math.max(114,Math.min(W*.724,(W-r*2)*1.28,742)),height=w*wings.naturalHeight/wings.naturalWidth;
        const root=r-6;
        const opening=between(t/.89);
        const reach=.88*(1-Math.pow(1-opening,2.06));
        // Reveal the existing filaments radially from each wing root. Only the
        // alpha mask moves, so the tips keep their natural shape as they ignite.
        if(!mask){
          const sheet=document.createElement('canvas');
          sheet.width=Math.ceil(w*.5*d);sheet.height=Math.ceil(height*d);
          mask=sheet.getContext('2d');
          mask?.scale(d,d);
        }
        if(mask)for(const sign of [-1,1]){
          const anchor=x+sign*root;
          const limb=sign===1?.5:0;
          const offset=(sign===1?.102:.398)*w;
          const y0=height*.764;
          mask.globalCompositeOperation='source-over';
          mask.clearRect(0,0,w*.5+1,height+1);
          mask.drawImage(wings,limb*wings.naturalWidth,0,wings.naturalWidth*.5,wings.naturalHeight,0,0,w*.5,height);
          if(reach<.812){
            const shade=mask.createRadialGradient(offset,y0,0,offset,y0,Math.max(1,reach*w));
            shade.addColorStop(0,'#fff');shade.addColorStop(.61,'#fff');
            shade.addColorStop(.82,'rgba(255,255,255,.47)');shade.addColorStop(1,'transparent');
            mask.globalCompositeOperation='destination-in';mask.fillStyle=shade;mask.fillRect(0,0,w*.5+1,height+1);
          }
          g.save();
          g.globalAlpha=arc*(.93-.13*between(t-.68));
          g.drawImage(mask.canvas,anchor-offset,y-y0,w*.5,height);
          g.restore();
        }
      }
      // Trails have separate drag, gravity, convective lift and cooling rates.
      for(const p of puffs) {
        const a=blast?t-p.phase*.27:(t+p.phase)%p.life, f=a/(p.life*(blast?1.54:1));
        if(a<0||f>1)continue;
        const sp=blast?(1-Math.exp(-a*2.4))/2.95:0;
        const cx=x+(blast?p.side*r*.66+p.vx*sp:p.u*r*.97)+Math.sin(a*12+p.wave)*(blast?4:2);
        const cy=blast?y+p.vy*sp-48*a+84*a*a:y-h+2+Math.pow(Math.abs(p.u),6)*h*.64-a*(28+35*p.phase);
        const bright=arc*between(7*f)*Math.pow(1-f,1.1),cold=blast&&p.side>0;
        g.save();g.lineWidth=p.radius;g.lineCap='round';g.globalAlpha=between((blast?1.4:1)*bright);
        g.strokeStyle=cold?'#81dfff':'#ffb946';g.beginPath();g.moveTo(cx,cy);
        g.lineTo(cx-(blast?p.vx*.044*Math.exp(-3.2*a):.6),cy-(blast?p.vy*.044*Math.exp(-3.2*a)-1.5:1.5));g.stroke();g.restore();
        if(p.radius>1)halo(cx,cy,4,4,cold?'#15a7ff':'#ff4300',bright*.74);
      }
      // Keep the label readable throughout the burst.
      for(const sign of [-1,1]){
        const q=x+sign*(r-6);
        const c=blast&&sign>0?'#008dff':'#ff4800';
        halo(q,y-h*.6,70,38,c,arc*(blast?.52:.35));
        if(blast)halo(x+sign*(r+(W*.31-r)*between(t*1.17)),y-h*.84,Math.min(W*.19,175),90,c,arc*.45);
        if(blast)halo(q,y-h,140,85,c,Math.exp(-t*7)*.88);
      }
      for(let i=0;i<35;i++){
        const u=(i/34-.5)*1.9,seed=i*137.5;
        const ph=(t*(1.42+.35*Math.sin(seed))+seed)%1,heat=Math.sin(ph*Math.PI);
        const bx=x+r*u,by=y-h+2+Math.pow(Math.abs(u),6)*h*.76;
        const hot=blast?Math.exp(-t*2.1)*2.87+.56:1;
        const ht=(10+17*(.52+.48*Math.sin(seed)))*heat*hot;
        const wind=Math.sin(t*9+seed)*6+u*4,wd=3+4*heat;
        g.save();g.translate(bx,by);g.globalAlpha=arc*heat*.66;
        const c=g.createLinearGradient(0,0,0,-ht-1),cold=blast&&u>0;
        c.addColorStop(0,cold?'#a5efff':'#ffe388');c.addColorStop(.34,cold?'#119bff':'#ff6a0e');c.addColorStop(1,cold?'#1626e500':'#ff200000');
        g.fillStyle=c;g.beginPath();g.moveTo(-wd,0);g.bezierCurveTo(-wd*.62,-ht*.74,wind*1.33,-ht*.49,wind,-ht);
        g.bezierCurveTo(wind*.22,-ht*.69,wd,-ht*.71,wd,0);g.fill();g.restore();
      }
      if(blast){g.save();g.globalCompositeOperation="destination-out";g.filter="blur(5px)";g.fillStyle="#000";g.beginPath();g.roundRect(x-r+8,y-h+4,rect.width-16,rect.height-8,h-4);g.fill();g.restore()}
      active.frame=requestAnimationFrame(render);
    }
    active.frame=requestAnimationFrame(render);
  }
  function install(root=document, selector='.fx-ignite', menu='.fx-lit'){
    const ac=new AbortController(), on=(el,ev,fn,capture=false)=>el.addEventListener(ev,fn,{capture,signal:ac.signal});
    const find=(e,s)=>e.target.closest?.(s);
    on(root,'pointermove',e=>{
      if(quiet()||e.pointerType==='touch')return;
      const a=find(e,menu); if(!a)return;
      const r=a.getBoundingClientRect();a.style.setProperty('--fx-x',e.clientX-r.left+'px');a.style.setProperty('--fx-y',e.clientY-r.top+'px');
    });
    on(root,'pointerover',e=>{const a=find(e,selector);if(a&&e.pointerType!=='touch'&&!a.contains(e.relatedTarget))light(a)});
    on(root,'focusin',e=>{const a=find(e,selector);if(a&&a.matches(':focus-visible'))light(a)});
    for(const ev of ['pointerout','focusout'])on(root,ev,e=>{const a=find(e,selector);if(a&&!a.contains(e.relatedTarget)&&active?.button===a&&!active.blast)stop()});
    on(root,'click',e=>{const a=find(e,selector);if(a&&!e.defaultPrevented)light(a,true)},true);
    for(const ev of ['blur','resize','pagehide'])on(window,ev,stop);
    // The host scrolls the Queue into view immediately after a successful submit.
    on(window,'scroll',()=>{if(!active?.blast)stop()},true);
    on(root,'keydown',e=>{if(e.key==='Escape')stop()},true);
    on(reduce,'change',stop);
    on(document,'visibilitychange',stop);
    return ()=>{ac.abort();stop()};
  }
  window.FenixFire={install,stop,quiet,showHover:button=>light(button,false)};
})();

/* Two separate sounds for Generate. Only an explicit click starts the main impulse. */
(() => {
  'use strict';
  function mount({selector,mode,urls,locked=()=>{}}){
    const life=new AbortController();
    let ctx, crackle=null, blast=null, target=null, fading=0, lastHit=-Infinity;
    const events=(host,name,fn,cap=false)=>host.addEventListener(name,fn,{capture:cap,signal:life.signal});
    const on=(name,handler,capture=false)=>events(document,name,handler,capture);
    const hit=e=>e.target.closest?.(selector);
    const valid=b=>b&&b.isConnected&&b.matches(selector)&&!b.matches(':disabled,[aria-disabled=true],[aria-busy=true],[data-done]');
    const decoded={};
    function ready(){
      if(mode()==='off'||life.signal.aborted)return false;
      try{
        if(!ctx){
          ctx=new AudioContext({latencyHint:'interactive'});
          for(const key of ['crackle','sunfire']){
            const uri=urls[key];
            const bytes=fetch(uri,{signal:life.signal}).then(r=>r.arrayBuffer());
            decoded[key]=bytes.then(data=>ctx.decodeAudioData(data)).catch(()=>null);
          }
        }
        if(ctx.state!=='running')ctx.resume().then(()=>locked(false)).catch(()=>locked(true));
        if(ctx.state!=='running'&&!navigator.userActivation?.hasBeenActive)locked(true);
        return true;
      }catch{return false}
    }
    function release(voice,seconds){
      if(!voice||!ctx)return;
      voice.cancelled=true;
      if(!voice.src)return;
      const now=ctx.currentTime;
      const env=voice.gain.gain;
      if(typeof env.cancelAndHoldAtTime==='function')env.cancelAndHoldAtTime(now);
      else {const v=env.value;env.cancelScheduledValues(now);env.setValueAtTime(v,now)}
      env.linearRampToValueAtTime(0,now+seconds);
      try{voice.src.stop(now+seconds+.006)}catch{}
    }
    function start(key,loop,level,fadeIn){
      if(!ready())return null;
      const voice={cancelled:false};
      decoded[key].then(buffer=>{
        if(!buffer||voice.cancelled||life.signal.aborted||ctx.state==='closed'||document.hidden){if(blast===voice)blast=null;return;}
        if(loop&&!valid(target))return;
        const src=voice.src=ctx.createBufferSource(),gain=voice.gain=ctx.createGain(),now=ctx.currentTime;
        src.buffer=buffer;src.loop=loop;src.connect(gain);gain.connect(ctx.destination);
        gain.gain.setValueAtTime(fadeIn?0:level,now);
        if(fadeIn)gain.gain.linearRampToValueAtTime(level,now+fadeIn);
        src.onended=()=>{src.disconnect();gain.disconnect();if(blast===voice)blast=null};
        src.start(now);
      }).catch(()=>{if(blast===voice)blast=null});
      return voice;
    }
    function leave(fade=.105){
      clearTimeout(fading);fading=0;
      target=null;release(crackle,fade);crackle=null;
    }
    function silence(){
      leave(.035);release(blast,.04);blast=null;
    }
    function hover(b){
      if(mode()!=='full'||!valid(b)||target===b||blast||performance.now()-lastHit<1250)return;
      leave();target=b;
      fading=setTimeout(()=>{
        if(valid(b)&&b===target&&!document.hidden&&mode()==='full')crackle=start('crackle',true,.41,.095)
      },68)
    }
    function ignite(b){
      if(!valid(b)||mode()==='off'||document.hidden||performance.now()-lastHit<250)return;
      lastHit=performance.now();
      leave(.025);
      release(blast,.02);blast=start('sunfire',false,.69,0);
    }
    function watch(){
      if(target&&(!valid(target)||target.getClientRects().length===0))leave();
    }
    on('pointerdown',()=>{if(document.querySelector(selector))ready()},true);
    on('keydown',e=>{if(e.key==='Escape'){silence();return}if((e.key==='Tab'||e.key==='Enter'||e.key===' ')&&document.querySelector(selector))ready()},true);
    on('pointerover',e=>{const b=hit(e);if(b&&e.pointerType!=='touch'&&!b.contains(e.relatedTarget))hover(b)});
    on('focusin',e=>{const b=hit(e);if(b&&b.matches(':focus-visible'))hover(b)});
    for(const ev of ['pointerout','focusout'])on(ev,e=>{
      if(target&&target.contains(e.target)&&!target.contains(e.relatedTarget))leave();
    });
    on('click',e=>{const b=hit(e);if(b&&!e.defaultPrevented)ignite(b)},true);
    on('visibilitychange',()=>{if(document.hidden)silence()});
    on('pointercancel',()=>leave(),true);
    events(window,'blur',silence);events(window,'pagehide',silence);
    events(window,'scroll',()=>leave(),true);
    const observer=new MutationObserver(watch);
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','disabled','aria-busy','aria-disabled','hidden']});
    function destroy(){
      life.abort();observer.disconnect();silence();if(ctx)ctx.close().catch(()=>{})
    }
    return {ready,hover,leave,silence,destroy};
  }
  window.FenixAudio={mount};
})();

/* Content Factory adapter. The host alone owns jobs, validation and queue state. */
(() => {
  'use strict';
  if (!window.FenixFire || window.fenixGenerateSound) return;
  const samples = {crackle:'fenix/crackle.mp3',sunfire:'fenix/sunfire.mp3'};
  const pref='fenix.generateSound';
  const modes=['full','click','off'];
  let mode='full';
  try {const m=localStorage.getItem(pref); if(modes.includes(m))mode=m;} catch {}
  const generationAudio=FenixAudio.mount({
    selector:'.genwrap button.fx-ignite[data-phase="idle"]',urls:samples,mode:()=>mode
  });
  const unmount = FenixFire.install(document,'.genwrap .fx-ignite','.side .fx-lit');
  document.addEventListener('change', e => {
    const select = e.target;
    if (!select.matches('.fx-sound') || !modes.includes(select.value)) return;
    mode = select.value;
    generationAudio.silence();
    if (mode !== 'off') generationAudio.ready();
    try { localStorage.setItem(pref,mode); } catch {}
    document.querySelectorAll('.fx-sound').forEach(s => { s.value = mode; });
  });
  window.fenixGenerateSound = () => mode;
  window.stopFenixFire = () => { FenixFire.stop(); generationAudio.silence(); };
  window.addEventListener('pagehide', e => {
    if (!e.persisted) { unmount(); generationAudio.destroy(); }
  });
})();
