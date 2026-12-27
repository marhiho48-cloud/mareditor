const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const canvas=$('#preview'),ctx=canvas.getContext('2d',{alpha:false}),stage=$('#stage');
const state={assets:[],clips:[],selected:null,playing:false,time:0,duration:0,zoom:65,raf:0,lastTick:0,undo:[],redo:[],audio:null,exporting:false,cropEditing:false,projectName:'Untitled Project'};
// Temporary Smart Guides: appear only while a POV is being aligned.
const smartGuideLayer=document.createElement('div');
smartGuideLayer.id='smartGuides';
Object.assign(smartGuideLayer.style,{position:'absolute',inset:'0',pointerEvents:'none',overflow:'hidden',zIndex:'8',display:'none'});
const guideV=document.createElement('div'),guideH=document.createElement('div');
Object.assign(guideV.style,{position:'absolute',top:'0',bottom:'0',width:'1px',background:'#36e58a',boxShadow:'0 0 4px #36e58a'});
Object.assign(guideH.style,{position:'absolute',left:'0',right:'0',height:'1px',background:'#36e58a',boxShadow:'0 0 4px #36e58a'});
smartGuideLayer.append(guideV,guideH);stage.append(smartGuideLayer);
function showSmartGuides(x=null,y=null){const on=x!==null||y!==null;smartGuideLayer.style.display=on?'block':'none';guideV.style.display=x===null?'none':'block';guideH.style.display=y===null?'none':'block';if(x!==null)guideV.style.left=`${x/1920*100}%`;if(y!==null)guideH.style.top=`${y/1080*100}%`;}
function snapAxis(pos,size,axis,c){
 const anchors=[{v:pos,edge:'start'},{v:pos+size/2,edge:'center'},{v:pos+size,edge:'end'}];
 const targets=[{v:axis==='x'?960:540}];
 for(const other of state.clips){if(other===c||other.type!=='video')continue;const o=axis==='x'?other.x:other.y,os=axis==='x'?other.w:other.h;targets.push({v:o},{v:o+os/2},{v:o+os});}
 let best=null;for(const a of anchors)for(const t of targets){const d=t.v-a.v;if(Math.abs(d)<=12&&(!best||Math.abs(d)<Math.abs(best.delta)))best={delta:d,target:t.v};}
 return best;
}
function smartSnap(c,x,y){const sx=snapAxis(x,c.w,'x',c),sy=snapAxis(y,c.h,'y',c);showSmartGuides(sx?.target??null,sy?.target??null);return{x:x+(sx?.delta||0),y:y+(sy?.delta||0)};}
let idSeq=1;const uid=()=>`c${idSeq++}`;const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));const containRect=(sw,sh,x,y,w,h)=>{const scale=Math.min(w/Math.max(1,sw),h/Math.max(1,sh)),rw=sw*scale,rh=sh*scale;return{x:x+(w-rw)/2,y:y+(h-rh)/2,w:rw,h:rh}};const fmt=t=>{t=Math.max(0,t||0);return `${String(Math.floor(t/60)).padStart(2,'0')}:${String(Math.floor(t%60)).padStart(2,'0')}.${String(Math.floor(t%1*100)).padStart(2,'0')}`};
function toast(msg){const el=$('#toast');el.textContent=msg;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),2600)}
function assetBy(id){return state.assets.find(a=>a.id===id)}function clipBy(id){return state.clips.find(c=>c.id===id)}function selected(){return clipBy(state.selected)}
function snapshot(){return JSON.stringify({clips:state.clips.map(({el,audioNode,gainNode,...c})=>c),selected:state.selected})}
function pushUndo(){state.undo.push(snapshot());if(state.undo.length>60)state.undo.shift();state.redo=[];updateUndo()}
function restore(s){const data=JSON.parse(s);state.clips=data.clips;state.selected=data.selected;for(const c of state.clips){const a=assetBy(c.assetId);if(a&&!c.el)makeElement(c,a)}renderAll()}
function undo(){if(!state.undo.length)return;state.redo.push(snapshot());restore(state.undo.pop());updateUndo()}
function redo(){if(!state.redo.length)return;state.undo.push(snapshot());restore(state.redo.pop());updateUndo()}
function updateUndo(){$('#undoBtn').disabled=!state.undo.length;$('#redoBtn').disabled=!state.redo.length}
function addAsset(file){const id=uid(),url=URL.createObjectURL(file),audio=file.type.startsWith('audio/');const asset={id,file,url,name:file.name,type:audio?'audio':'video'};state.assets.push(asset);if(!audio){const v=document.createElement('video');v.src=url;v.preload='metadata';v.muted=true;v.playsInline=true;v.onloadedmetadata=()=>{asset.duration=Number.isFinite(v.duration)?v.duration:0;const c=createClip(asset);c.out=asset.duration;recalc();renderAll()};asset.probe=v;}else{const a=document.createElement('audio');a.src=url;a.preload='metadata';a.onloadedmetadata=()=>{asset.duration=a.duration||0;const c=createClip(asset);c.out=asset.duration;recalc();renderAll()};asset.probe=a}renderMedia();}
function makeElement(c,a){const el=document.createElement(a.type==='audio'?'audio':'video');el.src=a.url;el.preload='auto';el.playsInline=true;el.crossOrigin='anonymous';el.muted=false;el.volume=1;c.el=el;if(a.type==='video'){el.muted=false;el.addEventListener('loadedmetadata',()=>{if(!c.out)c.out=el.duration||a.duration||0;draw()});el.addEventListener('loadeddata',draw);el.addEventListener('seeked',draw);el.addEventListener('error',()=>toast('Video tidak bisa dibaca browser: '+a.name));el.load()}else{el.addEventListener('loadeddata',draw);el.load()}setupAudio(c)}
function setupAudio(c){if(!state.audio||!c.el)return;try{if(!c.audioNode){const source=state.audio.ctx.createMediaElementSource(c.el);const gain=state.audio.ctx.createGain();source.connect(gain);gain.connect(state.audio.master);gain.connect(state.audio.record);c.audioNode=source;c.gainNode=gain;}updateAudioMix()}catch(e){console.warn('Audio routing:',e)}}
function updateAudioMix(){const soloClips=state.clips.filter(c=>c.solo);for(const c of state.clips){if(!c.gainNode)continue;const soloAllows=!soloClips.length||soloClips.some(s=>s.id===c.id);c.gainNode.gain.setTargetAtTime(c.muted||!soloAllows?0:(Number(c.volume)||0)/100,state.audio.ctx.currentTime,.015)}}
function ensureAudio(){if(state.audio)return;const AC=window.AudioContext||window.webkitAudioContext;if(!AC){toast('Web Audio API tidak didukung browser ini.');return}const ctxA=new AC(),master=ctxA.createGain(),record=ctxA.createMediaStreamDestination();master.connect(ctxA.destination);state.audio={ctx:ctxA,master,record};for(const c of state.clips)setupAudio(c);updateAudioMix()}
function createClip(a){pushUndo();const c={id:uid(),assetId:a.id,name:a.name,type:a.type,start:0,in:0,out:a.duration||0,x:0,y:0,w:960,h:540,cropL:0,cropT:0,cropR:0,cropB:0,volume:100,muted:false,solo:false,rotation:0,fontSize:64,textColor:'#ffffff',outlineColor:'#111111',outlineWidth:8};makeElement(c,a);state.clips.push(c);if(c.type==='video')autoLayout();state.selected=c.id;return c}

function autoLayout(){const vids=state.clips.filter(c=>c.type==='video'&&!c.customTransform);const total=vids.length;if(!vids.length)return;const cols=Math.ceil(Math.sqrt(total)),rows=Math.ceil(total/cols),cellW=1920/cols,cellH=1080/rows;let i=0;for(const c of vids){c.x=(i%cols)*cellW;c.y=Math.floor(i/cols)*cellH;c.w=cellW;c.h=cellH;i++}}
function recalc(){state.duration=Math.max(0,...state.clips.map(c=>c.start+Math.max(0,c.out-c.in)));$('#durationLabel').textContent=fmt(state.duration);}
function renderMedia(){$('#mediaList').innerHTML='';if(!state.assets.length){$('#mediaList').innerHTML='<div class="empty">Import video atau audio untuk mulai.</div>';return}for(const a of state.assets){const el=document.createElement('div');el.className='media-item';el.innerHTML=`<div class="media-thumb">${a.type==='video'?'▣':'♫'}</div><strong title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</strong><small>${a.type==='video'?'Video':'Audio'} · ${fmt(a.duration||0)}</small>`;el.onclick=()=>{const c=createClip(a);if(a.type==='video')c.out=a.duration||c.out;recalc();renderAll()};$('#mediaList').append(el)}}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))}
function renderAll(){recalc();updateAudioMix();renderTimeline();renderInspector();updateSelectionBox();draw();updateTime()}
function renderTimeline(){const inner=$('#timelineInner'),tracks=$('#tracks'),px=state.zoom;inner.style.width=`${Math.max(900,84+state.duration*px+200)}px`;$('#ruler').style.setProperty('--tick',`${px*5}px`);$('#ruler').innerHTML='';for(let t=0;t<=Math.max(10,state.duration);t+=5){const s=document.createElement('span');s.style.left=`${t*px}px`;s.textContent=fmt(t).slice(0,5);$('#ruler').append(s)}tracks.innerHTML='';state.clips.forEach((c,i)=>{const row=document.createElement('div');row.className='track';row.dataset.id=c.id;const label=document.createElement('div');label.className='track-label';label.textContent=`${c.type==='audio'?'♫':'▣'} ${c.name}`;row.append(label);const clip=document.createElement('div');clip.className=`clip ${c.type==='audio'?'audio':''} ${state.selected===c.id?'selected':''}`;clip.dataset.id=c.id;clip.style.left=`${c.start*px}px`;clip.style.width=`${Math.max(12,(c.out-c.in)*px)}px`;clip.textContent=c.name;const leftGrip=document.createElement('i'),rightGrip=document.createElement('i');leftGrip.className='trim-grip left';leftGrip.dataset.trim='left';rightGrip.className='trim-grip right';rightGrip.dataset.trim='right';clip.append(leftGrip,rightGrip);clip.addEventListener('pointerdown',timelinePointer);row.append(clip);tracks.append(row)});const ph=$('#playhead');ph.style.left=`${84+state.time*px}px`}
function renderInspector(){
 const c=selected(),root=$('#inspectorContent');
 $('#selectedLabel').textContent=c?c.name:'Tidak ada pilihan';
 if(!c){root.innerHTML='<div class="empty">Pilih POV di preview atau timeline.</div>';return}
 const cropLabel=state.cropEditing?'Selesai crop':'Mulai crop manual';
 root.innerHTML=`
 <div class="field"><label>Nama klip</label><input data-k="name" type="text" value="${escapeHtml(c.name)}"></div>
 <div class="field-row"><div class="field"><label>Posisi X</label><input data-k="x" type="number" value="${Math.round(c.x)}"></div><div class="field"><label>Posisi Y</label><input data-k="y" type="number" value="${Math.round(c.y)}"></div></div>
 <div class="field-row"><div class="field"><label>Lebar</label><input data-k="w" type="number" min="1" value="${Math.round(c.w)}"></div><div class="field"><label>Tinggi</label><input data-k="h" type="number" min="1" value="${Math.round(c.h)}"></div></div>
 <div class="field"><label>Rotasi <span>${Math.round(c.rotation)}°</span></label><input data-k="rotation" type="range" min="-180" max="180" value="${c.rotation}"></div>
 <hr><b>Crop manual</b>
 <p class="helper-copy">Atur crop langsung di preview. Seret sudut atau sisi bingkai crop dengan jari; tidak perlu memasukkan angka.</p>
 <div class="field-actions"><button data-action="cropMode" class="primary">${cropLabel}</button><button data-action="resetCrop">Reset crop</button></div>
 <hr><b>Waktu klip</b>
 <div class="field-row"><div class="field"><label>Mulai proyek (detik)</label><input data-k="start" type="number" min="0" step="0.1" value="${c.start.toFixed(2)}"></div><div class="field"><label>In point (detik)</label><input data-k="in" type="number" min="0" step="0.1" value="${c.in.toFixed(2)}"></div><div class="field"><label>Out point (detik)</label><input data-k="out" type="number" min="0" step="0.1" value="${c.out.toFixed(2)}"></div></div>
 <hr><b>Audio POV</b><div class="field"><label>Volume <span>${c.volume}%</span></label><input data-k="volume" type="range" min="0" max="150" value="${c.volume}"></div>
 <div class="field-actions"><button data-action="mute">${c.muted?'Unmute':'Mute'}</button><button data-action="solo">${c.solo?'Matikan Solo':'Solo'}</button><button data-action="resetTransform">Reset posisi / ukuran</button></div>
 ${c.type==='text'?`<hr><b>Gaya teks</b><div class="field"><label>Isi teks</label><input data-k="text" type="text" value="${escapeHtml(c.text||'')}"></div><div class="field-row"><div class="field"><label>Ukuran</label><input data-k="fontSize" type="number" min=8 max=300 value="${c.fontSize||64}"></div><div class="field"><label>Outline</label><input data-k="outlineWidth" type="number" min=0 max=30 value="${c.outlineWidth??8}"></div></div><div class="field-row"><div class="field"><label>Warna teks</label><input data-k="textColor" type="color" value="${c.textColor||'#ffffff'}"></div><div class="field"><label>Warna outline</label><input data-k="outlineColor" type="color" value="${c.outlineColor||'#111111'}"></div></div>`:''}`;
}
function updateSelectionBox(){
 const c=selected(),box=$('#selectionBox'),crop=$('#cropBox');
 if(!c||c.type!=='video'){box.classList.add('hidden');crop.classList.add('hidden');return}
 const r=stage.getBoundingClientRect(),sx=r.width/1920,sy=r.height/1080,sourceW=c.el?.videoWidth||1920,sourceH=c.el?.videoHeight||1080,imageRect=containRect(sourceW,sourceH,c.x,c.y,c.w,c.h);
 if(state.cropEditing){
  box.classList.add('hidden');crop.classList.remove('hidden');
  const l=clamp(Number(c.cropL)||0,0,94)/100,t=clamp(Number(c.cropT)||0,0,94)/100;
  const rr=clamp(Number(c.cropR)||0,0,94)/100,b=clamp(Number(c.cropB)||0,0,94)/100;
  crop.style.left=`${(imageRect.x+imageRect.w*l)*sx}px`;crop.style.top=`${(imageRect.y+imageRect.h*t)*sy}px`;
  crop.style.width=`${Math.max(8,imageRect.w*(1-l-rr)*sx)}px`;crop.style.height=`${Math.max(8,imageRect.h*(1-t-b)*sy)}px`;
 }else{
  crop.classList.add('hidden');box.classList.remove('hidden');
  box.style.left=`${c.x*sx}px`;box.style.top=`${c.y*sy}px`;box.style.width=`${c.w*sx}px`;box.style.height=`${c.h*sy}px`;
 }
}
function draw(){
 ctx.fillStyle='#000';ctx.fillRect(0,0,1920,1080);
 const active=state.clips.filter(c=>c.type==='video'&&state.time>=c.start&&state.time<c.start+(c.out-c.in));let painted=0;
 for(const c of active){
  const v=c.el;if(!v||v.readyState<2)continue;
  const sw=v.videoWidth||1920,sh=v.videoHeight||1080;
  const editing=state.cropEditing&&state.selected===c.id;
  const l=editing?0:clamp(Number(c.cropL)||0,0,94)/100;
  const t=editing?0:clamp(Number(c.cropT)||0,0,94)/100;
  const rr=editing?0:clamp(Number(c.cropR)||0,0,94)/100;
  const b=editing?0:clamp(Number(c.cropB)||0,0,94)/100;
  const cw=sw*(1-l-rr),ch=sh*(1-t-b);if(cw<=0||ch<=0)continue;
  const fit=containRect(cw,ch,0,0,c.w,c.h);
  ctx.save();ctx.translate(c.x+c.w/2,c.y+c.h/2);ctx.rotate((c.rotation||0)*Math.PI/180);
  try{ctx.drawImage(v,sw*l,sh*t,cw,ch,fit.x-c.w/2,fit.y-c.h/2,fit.w,fit.h);painted++}catch{}
  ctx.restore();
  if(!state.exporting&&state.selected===c.id&&!editing){ctx.save();ctx.strokeStyle='#a78bfa';ctx.lineWidth=3;ctx.strokeRect(c.x,c.y,c.w,c.h);ctx.restore()}
 }
 if(!state.exporting&&active.length&&!painted){ctx.save();ctx.fillStyle='#c9c9d4';ctx.font='600 42px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('Menyiapkan frame video…',960,540);ctx.restore()}
 for(const c of state.clips.filter(x=>x.type==='text'&&state.time>=x.start&&state.time<x.start+(x.out-x.in))){ctx.save();ctx.font=`bold ${c.fontSize||64}px system-ui`;ctx.textBaseline='top';ctx.lineWidth=c.outlineWidth??8;ctx.strokeStyle=c.outlineColor||'#111111';ctx.fillStyle=c.textColor||'#ffffff';ctx.strokeText(c.text,c.x,c.y);ctx.fillText(c.text,c.x,c.y);ctx.restore()}
}
function tick(now){if(!state.playing)return;const dt=Math.min(.1,(now-state.lastTick)/1000||0);state.lastTick=now;state.time+=dt;if(state.time>=state.duration){state.time=state.duration;pause()}syncMedia();draw();updateTime();$('#playhead').style.left=`${84+state.time*state.zoom}px`;state.raf=requestAnimationFrame(tick)}
function syncMedia(){for(const c of state.clips){if(!c.el)continue;const local=state.time-c.start+c.in,active=state.time>=c.start&&state.time<c.start+(c.out-c.in);if(c.type==='video'){if(active){if(Math.abs(c.el.currentTime-local)>.18)try{c.el.currentTime=local}catch{}if(state.playing&&c.el.paused)c.el.play().catch(()=>{})}else if(!c.el.paused)c.el.pause()}else{if(active){if(Math.abs(c.el.currentTime-local)>.18)try{c.el.currentTime=local}catch{}if(state.playing&&c.el.paused)c.el.play().catch(()=>{})}else if(!c.el.paused)c.el.pause()}}}
function play(){if(!state.clips.length){toast('Import video dulu.');return}if(state.time>=state.duration)state.time=0;ensureAudio();state.audio?.ctx.resume();state.playing=true;$('#playBtn').textContent='Ⅱ';state.lastTick=performance.now();syncMedia();state.raf=requestAnimationFrame(tick)}function pause(){state.playing=false;cancelAnimationFrame(state.raf);for(const c of state.clips)c.el?.pause();$('#playBtn').textContent='▶'}function seek(t){state.time=clamp(t,0,state.duration);syncMedia();draw();updateTime();$('#playhead').style.left=`${84+state.time*state.zoom}px`}
function updateTime(){$('#timeReadout').textContent=`${fmt(state.time)} / ${fmt(state.duration)}`}
function timelinePointer(e){e.preventDefault();const el=e.currentTarget,id=el.dataset.id,c=clipBy(id);if(!c)return;select(id);pushUndo();const trim=e.target.dataset.trim||'',startX=e.clientX,orig={start:c.start,in:c.in,out:c.out},px=state.zoom;el.setPointerCapture(e.pointerId);const move=ev=>{const delta=(ev.clientX-startX)/px;if(trim==='left'){const d=clamp(delta,-orig.start,Math.max(0,orig.out-orig.in-.1));c.start=orig.start+d;c.in=orig.in+d;}else if(trim==='right'){const maxOut=assetBy(c.assetId)?.duration??orig.out;c.out=clamp(orig.out+delta,orig.in+.1,maxOut||orig.out+delta);}else{c.start=Math.max(0,orig.start+delta);}el.style.left=`${c.start*px}px`;el.style.width=`${Math.max(12,(c.out-c.in)*px)}px`;recalc();draw();updateSelectionBox()};const up=()=>{el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);renderAll()};el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up)}
function select(id){state.selected=id;state.cropEditing=false;$$('#tracks .clip').forEach(el=>el.classList.toggle('selected',el.dataset.id===id));renderInspector();updateSelectionBox();draw()}
let gestures=new Map(),gestureStart=null;
stage.addEventListener('pointerdown',e=>{
 if(e.target.closest('#cropBox')||e.target.closest('#selectionBox'))return;
 const r=stage.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*1920,y=(e.clientY-r.top)/r.height*1080;
 const hit=[...state.clips].reverse().find(c=>c.type==='video'&&state.time>=c.start&&state.time<c.start+c.out-c.in&&x>=c.x&&x<=c.x+c.w&&y>=c.y&&y<=c.y+c.h);
 if(!hit){if(e.target===canvas)select(null);return}
 if(state.selected!==hit.id)select(hit.id);
 if(gestures.size===0)pushUndo();stage.setPointerCapture(e.pointerId);gestures.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(gestures.size===1)gestureStart={clip:hit,x:hit.x,y:hit.y,w:hit.w,h:hit.h,startX:e.clientX,startY:e.clientY,dist:0};
 else if(gestures.size===2){const pts=[...gestures.values()];gestureStart={...gestureStart,dist:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)||1,baseW:hit.w,baseH:hit.h};}
});
stage.addEventListener('pointermove',e=>{
 if(!gestures.has(e.pointerId)||!gestureStart)return;
 gestures.set(e.pointerId,{x:e.clientX,y:e.clientY});const c=gestureStart.clip;c.customTransform=true;
 const r=stage.getBoundingClientRect();
 if(gestures.size>=2){const pts=[...gestures.values()],d=Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),scale=d/(gestureStart.dist||1);c.w=Math.max(20,gestureStart.baseW*scale);c.h=Math.max(20,gestureStart.baseH*scale);const mx=((pts[0].x+pts[1].x)/2-r.left)/r.width*1920,my=((pts[0].y+pts[1].y)/2-r.top)/r.height*1080;const p=smartSnap(c,mx-c.w/2,my-c.h/2);c.x=p.x;c.y=p.y;}
 else{const x=gestureStart.x+(e.clientX-gestureStart.startX)/r.width*1920,y=gestureStart.y+(e.clientY-gestureStart.startY)/r.height*1080;const p=smartSnap(c,x,y);c.x=p.x;c.y=p.y;}
 updateSelectionBox();draw();
});
function endGesture(e){
 if(!gestures.has(e.pointerId))return;gestures.delete(e.pointerId);
 if(!gestures.size){showSmartGuides();if(gestureStart){renderInspector();renderTimeline()}gestureStart=null;return}
 const c=gestureStart?.clip;if(!c)return;
 const remaining=[...gestures.values()];
 if(remaining.length===1){gestureStart={clip:c,x:c.x,y:c.y,w:c.w,h:c.h,startX:remaining[0].x,startY:remaining[0].y,dist:0};}
}
stage.addEventListener('pointerup',endGesture);stage.addEventListener('pointercancel',endGesture);

// Resize the selected POV with the four corner grips.
let resizeGesture=null;
$('#selectionBox').addEventListener('pointerdown',e=>{
 const h=e.target.dataset.handle,c=selected();if(!h||!c||c.type!=='video')return;
 e.preventDefault();e.stopPropagation();pushUndo();const r=stage.getBoundingClientRect();
 resizeGesture={pointerId:e.pointerId,handle:h,c,startX:e.clientX,startY:e.clientY,x:c.x,y:c.y,w:c.w,hgt:c.h,scaleX:1920/r.width,scaleY:1080/r.height};
 $('#selectionBox').setPointerCapture(e.pointerId);
});
$('#selectionBox').addEventListener('pointermove',e=>{
 if(!resizeGesture||e.pointerId!==resizeGesture.pointerId)return;const g=resizeGesture,dx=(e.clientX-g.startX)*g.scaleX,dy=(e.clientY-g.startY)*g.scaleY,c=g.c;c.customTransform=true;
 if(g.handle.includes('r'))c.w=Math.max(40,g.w+dx);if(g.handle.includes('l')){c.w=Math.max(40,g.w-dx);c.x=g.x+(g.w-c.w)}
 if(g.handle.includes('b'))c.h=Math.max(40,g.hgt+dy);if(g.handle.includes('t')){c.h=Math.max(40,g.hgt-dy);c.y=g.y+(g.hgt-c.h)}
 updateSelectionBox();draw();
});
function endResize(e){if(resizeGesture&&e.pointerId===resizeGesture.pointerId){resizeGesture=null;renderInspector();renderTimeline()}}
$('#selectionBox').addEventListener('pointerup',endResize);$('#selectionBox').addEventListener('pointercancel',endResize);

// Manual crop: drag the visible crop frame's corners or sides. Values remain percentages internally.
let cropGesture=null;
$('#cropBox').addEventListener('pointerdown',e=>{
 const edge=e.target.dataset.edge,c=selected();if(!edge||!c||c.type!=='video')return;
 e.preventDefault();e.stopPropagation();pushUndo();
 cropGesture={pointerId:e.pointerId,edge,c,startX:e.clientX,startY:e.clientY,l:Number(c.cropL)||0,r:Number(c.cropR)||0,t:Number(c.cropT)||0,b:Number(c.cropB)||0};
 $('#cropBox').setPointerCapture(e.pointerId);
});
$('#cropBox').addEventListener('pointermove',e=>{
 if(!cropGesture||e.pointerId!==cropGesture.pointerId)return;
 const g=cropGesture,c=g.c,r=stage.getBoundingClientRect(),fit=containRect(c.el?.videoWidth||1920,c.el?.videoHeight||1080,c.x,c.y,c.w,c.h),clipW=Math.max(1,fit.w*r.width/1920),clipH=Math.max(1,fit.h*r.height/1080),dx=(e.clientX-g.startX)/clipW*100,dy=(e.clientY-g.startY)/clipH*100;
 let l=g.l,rr=g.r,t=g.t,b=g.b;
 if(g.edge.includes('l'))l=clamp(g.l+dx,0,94-g.r-4);if(g.edge.includes('r'))rr=clamp(g.r-dx,0,94-g.l-4);
 if(g.edge.includes('t'))t=clamp(g.t+dy,0,94-g.b-4);if(g.edge.includes('b'))b=clamp(g.b-dy,0,94-g.t-4);
 c.cropL=l;c.cropR=rr;c.cropT=t;c.cropB=b;updateSelectionBox();draw();
});
function endCrop(e){if(cropGesture&&e.pointerId===cropGesture.pointerId){cropGesture=null;renderInspector();updateSelectionBox();draw()}}
$('#cropBox').addEventListener('pointerup',endCrop);$('#cropBox').addEventListener('pointercancel',endCrop);
$('#inspectorContent').addEventListener('change',e=>{
 const k=e.target.dataset.k,c=selected();if(!k||!c)return;let v=e.target.type==='text'?e.target.value:Number(e.target.value);
 if(typeof v==='number'&&!Number.isFinite(v))return;pushUndo();
 if(['w','h'].includes(k))v=Math.max(1,v);
 if(['start','in','out','x','y','rotation','volume'].includes(k))v=Math.max(0,v);
 c[k]=v;if(['x','y','w','h','rotation'].includes(k))c.customTransform=true;
 if(c.type==='text'&&k==='name')c.text=v;if(c.type==='text'&&k==='text')c.name=v;
 if(k==='volume')updateAudioMix();
 renderAll();
});
$('#inspectorContent').addEventListener('click',e=>{
 const action=e.target.dataset.action,c=selected();if(!action||!c)return;
 if(action==='cropMode'){if(c.type!=='video'){toast('Crop hanya tersedia untuk klip video.');return}state.cropEditing=!state.cropEditing;renderInspector();updateSelectionBox();draw();return}
 pushUndo();
 if(action==='resetTransform'){Object.assign(c,{x:0,y:0,w:960,h:540,rotation:0,customTransform:false});autoLayout()}
 if(action==='resetCrop'){Object.assign(c,{cropL:0,cropR:0,cropT:0,cropB:0});}
 if(action==='mute'){c.muted=!c.muted;updateAudioMix()}
 if(action==='solo'){c.solo=!c.solo;updateAudioMix()}
 renderAll();
});
$('#fileInput').addEventListener('change',e=>{for(const f of e.target.files)addAsset(f);e.target.value=''});$('#addMediaBtn').onclick=()=>$('#fileInput').click();$('#playBtn').onclick=()=>state.playing?pause():play();$('#toStartBtn').onclick=()=>seek(0);$('#toEndBtn').onclick=()=>seek(state.duration);$('#undoBtn').onclick=undo;$('#redoBtn').onclick=redo;$('#deleteBtn').onclick=$('#deleteClipBtn').onclick=()=>{if(!state.selected)return;pushUndo();const c=clipBy(state.selected);c?.el?.pause();state.clips=state.clips.filter(x=>x.id!==state.selected);state.selected=null;renderAll()};$('#splitBtn').onclick=()=>{const c=selected();if(!c)return;const local=state.time-c.start+c.in;if(local<=c.in+.03||local>=c.out-.03){toast('Playhead harus berada di dalam klip.');return}pushUndo();const second={...c,id:uid(),start:state.time,in:local,el:null,audioNode:null,gainNode:null};c.out=local;makeElement(second,assetBy(second.assetId));state.clips.push(second);state.selected=second.id;renderAll()};$('#duplicateBtn').onclick=()=>{const c=selected();if(!c)return;pushUndo();const copy={...c,id:uid(),start:c.start+(c.out-c.in),el:null,audioNode:null,gainNode:null};makeElement(copy,assetBy(copy.assetId));state.clips.push(copy);state.selected=copy.id;renderAll()};$('#addTextBtn').onclick=()=>{const text=prompt('Tulis teks overlay:');if(!text)return;pushUndo();const c={id:uid(),assetId:null,name:text,type:'text',text,start:state.time,in:0,out:Math.max(2,state.duration-state.time),x:100,y:100,w:700,h:100,cropL:0,cropT:0,cropR:0,cropB:0,rotation:0,volume:0,muted:false,solo:false};state.clips.push(c);state.selected=c.id;renderInspector();toast('Overlay teks dasar ditambahkan (pengaturan teks lanjutan belum tersedia).')};
$('#timelineZoom').oninput=e=>{state.zoom=Number(e.target.value);renderTimeline()};$('#zoomInBtn').onclick=()=>{$('#timelineZoom').value=state.zoom=clamp(state.zoom+10,20,180);renderTimeline()};$('#zoomOutBtn').onclick=()=>{$('#timelineZoom').value=state.zoom=clamp(state.zoom-10,20,180);renderTimeline()};$('#timelineScroll').addEventListener('click',e=>{if(e.target.closest('.clip'))return;const r=$('#timelineInner').getBoundingClientRect();seek((e.clientX-r.left-84)/state.zoom)});$('#fitBtn').onclick=()=>{stage.style.width='100%';stage.style.maxWidth='100%';stage.style.aspectRatio='16/9'};$('#inspectorToggle').onclick=()=>{document.body.classList.toggle('show-inspector');$('#inspectorToggle').textContent=document.body.classList.contains('show-inspector')?'Close':'Adjust'};$('#fullscreenBtn').onclick=()=>stage.requestFullscreen?.();
$('#saveBtn').onclick=saveProject;$('#projectName').onchange=e=>state.projectName=e.target.value;$('#exportBtn').onclick=()=>{$('#exportDialog').showModal();$('#exportMessage').textContent='MP4 hanya tersedia jika browser mendukung MediaRecorder MP4. Browser Android umumnya menghasilkan WebM; aplikasi akan memberi tahu format aktual.'};
async function saveProject(){try{const db=await openDB();const payload={name:$('#projectName').value,clips:state.clips.map(({el,audioNode,gainNode,...c})=>c),assets:state.assets.map(a=>({id:a.id,name:a.name,type:a.type,file:a.file})),time:state.time};await dbPut(db,'projects',{id:'autosave',payload});toast('Proyek tersimpan di penyimpanan browser.')}catch(e){toast('Gagal menyimpan: '+e.message)}}
function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open('mareditor-db',1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains('projects'))req.result.createObjectStore('projects',{keyPath:'id'})};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}function dbPut(db,store,val){return new Promise((resolve,reject)=>{const r=db.transaction(store,'readwrite').objectStore(store).put(val);r.onsuccess=()=>resolve();r.onerror=()=>reject(r.error)})}
async function loadProject(){try{const db=await openDB(),p=await new Promise((res,rej)=>{const r=db.transaction('projects').objectStore('projects').get('autosave');r.onsuccess=()=>res(r.result?.payload);r.onerror=()=>rej(r.error)});if(!p)return;state.projectName=p.name;$('#projectName').value=p.name;for(const a of p.assets){const asset={id:a.id,name:a.name,type:a.type,file:a.file,url:URL.createObjectURL(a.file)};state.assets.push(asset)}for(const c of p.clips){const cc={...c,el:null,audioNode:null,gainNode:null};state.clips.push(cc);if(cc.assetId)makeElement(cc,assetBy(cc.assetId))}state.time=p.time||0;renderMedia();renderAll();toast('Autosave proyek dipulihkan.')}catch(e){console.warn(e)}}
function waitEvent(target,event,errorEvent='error',timeout=12000){
 return new Promise((resolve,reject)=>{let done=false;const clean=()=>{target.removeEventListener(event,ok);target.removeEventListener(errorEvent,fail);clearTimeout(timer)};const ok=()=>{if(done)return;done=true;clean();resolve()};const fail=()=>{if(done)return;done=true;clean();reject(new Error('Media gagal dimuat. Periksa file sumber atau ruang penyimpanan.'))};const timer=setTimeout(()=>{if(done)return;done=true;clean();reject(new Error('Waktu tunggu media habis. Coba reload dan gunakan file video yang lebih pendek.'))},timeout);target.addEventListener(event,ok,{once:true});target.addEventListener(errorEvent,fail,{once:true});});
}
async function seekElement(el,time){
 if(!el||!Number.isFinite(time))return;
 const safe=Math.max(0,Math.min(time,Number.isFinite(el.duration)?Math.max(0,el.duration-.04):time));
 if(Math.abs((el.currentTime||0)-safe)<.035&&el.readyState>=2)return;
 const pending=waitEvent(el,'seeked','error',10000);try{el.currentTime=safe}catch(e){throw new Error('Tidak bisa memindahkan posisi video: '+e.message)}await pending;
 if(el.readyState<2){const ready=waitEvent(el,'loadeddata','error',10000);await ready;}
}
async function waitForMediaReady(){
 const media=state.clips.filter(c=>c.el&&['video','audio'].includes(c.type));
 for(const c of media){const el=c.el;if(el.readyState<1){const m=waitEvent(el,'loadedmetadata','error',15000);el.load();await m;}if(el.readyState<2){const d=waitEvent(el,'loadeddata','error',15000);await d;}}
 // Pre-position every source, including POVs that begin later, before recording starts.
 for(const c of media){c.el.pause();await seekElement(c.el,c.in||0);}
}
function makeDownload(blob,ext){
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;
 a.download=`${($('#projectName').value||'mareditor').replace(/[^a-z0-9-_]/gi,'_')}.${ext}`;
 document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),180000);
}
async function exportVideo(){
 if(state.exporting)return;
 if(!state.clips.some(c=>c.type==='video')){toast('Belum ada video untuk diekspor.');return;}
 recalc();if(!(state.duration>0)){toast('Durasi proyek kosong. Periksa titik In/Out klip.');return;}
 if(!window.MediaRecorder||!canvas.captureStream){toast('Browser ini belum mendukung export kanvas. Gunakan Chrome versi terbaru.');return;}
 const fps=Number($('#exportFps').value)||30,want=$('#exportFormat').value;
 const mp4Candidates=['video/mp4;codecs="avc1.42E01E,mp4a.40.2"','video/mp4'];
 const webmCandidates=['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];
 const directMp4=mp4Candidates.find(m=>MediaRecorder.isTypeSupported(m));
 const recorderMime=want==='webm'?webmCandidates.find(m=>MediaRecorder.isTypeSupported(m)):(directMp4||webmCandidates.find(m=>MediaRecorder.isTypeSupported(m)));
 if(!recorderMime){toast('Browser tidak menyediakan encoder video yang didukung.');return;}
 const needMp4=want==='mp4'||(want==='auto'&&!!directMp4);
 const previous=state.time,duration=state.duration;
 $('#startExportBtn').disabled=true;$('#exportProgress').classList.remove('hidden');$('#progressBar').style.width='0%';
 $('#exportMessage').textContent='Menyiapkan semua POV dan audio… jangan pindah tab atau kunci layar.';
 state.exporting=true;pause();
 let stream=null,recorder=null,chunks=[],finished=false;
 try{
  ensureAudio();if(state.audio)await state.audio.ctx.resume();
  await waitForMediaReady();
  state.time=0;draw();
  // Let the first decoded frame reach the canvas before capture begins.
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  stream=canvas.captureStream(fps);
  const audioTracks=state.audio?.record.stream.getAudioTracks()||[];for(const t of audioTracks)stream.addTrack(t);
  recorder=new MediaRecorder(stream,{mimeType:recorderMime,videoBitsPerSecond:9000000,audioBitsPerSecond:192000});
  recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data)};
  const stopped=new Promise((resolve,reject)=>{recorder.onerror=e=>reject(e.error||new Error('Perekaman browser terhenti.'));recorder.onstop=resolve;});
  recorder.start(1000);
  state.playing=true;$('#playBtn').textContent='Ⅱ';
  const started=performance.now();
  const frame=now=>{
   if(finished)return;
   const elapsed=(now-started)/1000;
   state.time=Math.min(duration,elapsed);syncMedia();draw();updateTime();
   $('#progressBar').style.width=`${clamp(elapsed/duration*100,0,100)}%`;
   $('#playhead').style.left=`${84+state.time*state.zoom}px`;
   if(elapsed>=duration){finished=true;pause();try{recorder.stop()}catch{};return;}
   requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  await stopped;
  const recordedBlob=new Blob(chunks,{type:recorder.mimeType||recorderMime});
  stream.getTracks().forEach(t=>t.stop());stream=null;
  if(!recordedBlob.size)throw new Error('Hasil rekaman kosong. Browser menghentikan perekaman sebelum data terkumpul.');
  if(needMp4&&!((recorder.mimeType||recorderMime).startsWith('video/mp4'))){
   $('#exportMessage').textContent='Video selesai direkam. Format MP4 perlu encoder tambahan yang besar; sedang mencoba konversi…';
   // MP4 conversion is only attempted when the standalone encoder can be loaded.
   try{
    const mp4Blob=await convertRecordedToMp4(recordedBlob,p=>{$('#progressBar').style.width=`${50+clamp(p,0,1)*49}%`;$('#exportMessage').textContent='Mengubah ke MP4 H.264 + AAC…';});
    makeDownload(mp4Blob,'mp4');$('#exportMessage').textContent=`Selesai: MP4 H.264 + AAC · ${fmt(duration)}.`;$('#progressBar').style.width='100%';toast('Export MP4 selesai.');
   }catch(convertError){
    makeDownload(recordedBlob,'webm');$('#exportMessage').textContent='Konversi MP4 tidak tersedia di browser ini. Video WebM sudah diunduh sebagai cadangan. '+convertError.message;$('#progressBar').style.width='100%';toast('MP4 gagal; file WebM cadangan diunduh.');
   }
  }else{
   const ext=(recorder.mimeType||recorderMime).includes('mp4')?'mp4':'webm';makeDownload(recordedBlob,ext);
   $('#exportMessage').textContent=`Selesai: ${fmt(duration)} · ${ext.toUpperCase()}.`;
   $('#progressBar').style.width='100%';toast(`Export selesai (${ext.toUpperCase()}).`);
  }
 }catch(e){
  finished=true;
  if(recorder&&recorder.state!=='inactive')try{recorder.stop()}catch{}
  if(stream)stream.getTracks().forEach(t=>t.stop());
  $('#exportMessage').textContent='Export gagal: '+(e?.message||String(e));toast('Export gagal: '+(e?.message||'periksa file sumber'));
 }finally{
  state.exporting=false;state.playing=false;pause();$('#startExportBtn').disabled=false;seek(previous);updateSelectionBox();draw();
 }
}
async function convertRecordedToMp4(blob,onProgress){
 // Single-thread FFmpeg WebAssembly. The first encoder load is roughly 30 MB; low-memory phones may reject it.
 const pkg='https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm';
 const core='https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm';
 const {FFmpeg}=await import(`${pkg}/index.js`);
 const {toBlobURL}=await import('https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/esm/index.js');
 const ffmpeg=new FFmpeg();let classWorkerURL=null;
 try{
  const [coreURL,wasmURL,workerResponse]=await Promise.all([
   toBlobURL(`${core}/ffmpeg-core.js`,'text/javascript'),
   toBlobURL(`${core}/ffmpeg-core.wasm`,'application/wasm'),
   fetch(`${pkg}/worker.js`)
  ]);
  if(!workerResponse.ok)throw new Error('Worker encoder tidak bisa dimuat.');
  let workerSource=await workerResponse.text();
  // The worker is hosted as a same-origin Blob; rewrite its relative ES-module imports to the pinned CDN package.
  workerSource=workerSource.replace(/(["'])\.\/([^"']+)\1/g,(_m,q,path)=>`${q}${pkg}/${path}${q}`);
  classWorkerURL=URL.createObjectURL(new Blob([workerSource],{type:'text/javascript'}));
  await ffmpeg.load({coreURL,wasmURL,classWorkerURL});
  ffmpeg.on('progress',({progress})=>onProgress?.(progress||0));
  await ffmpeg.writeFile('input.webm',new Uint8Array(await blob.arrayBuffer()));
  const exitCode=await ffmpeg.exec(['-i','input.webm','-map','0:v:0','-map','0:a?','-c:v','libx264','-preset','ultrafast','-crf','23','-pix_fmt','yuv420p','-c:a','aac','-b:a','192k','-movflags','+faststart','output.mp4']);
  if(exitCode!==0)throw new Error('Encoder MP4 gagal. Coba klip lebih pendek atau pilih WebM.');
  const data=await ffmpeg.readFile('output.mp4');
  if(!data||!data.length)throw new Error('Hasil MP4 kosong.');
  return new Blob([data],{type:'video/mp4'});
 }finally{
  try{ffmpeg.terminate()}catch{}
  if(classWorkerURL)URL.revokeObjectURL(classWorkerURL);
 }
}
$('#startExportBtn').onclick=exportVideo;
document.addEventListener('keydown',e=>{if(/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;if(e.code==='Space'){e.preventDefault();state.playing?pause():play()}else if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();e.shiftKey?redo():undo()}else if(e.key==='Delete'||e.key==='Backspace'){if(state.selected){e.preventDefault();$('#deleteClipBtn').click()}}});
// Repaint when source frames change and keep canvas responsive.
function paintLoop(){if(!state.playing){draw();requestAnimationFrame(paintLoop)}}requestAnimationFrame(paintLoop);window.addEventListener('resize',updateSelectionBox);window.addEventListener('beforeunload',()=>{for(const a of state.assets)URL.revokeObjectURL(a.url)});
if('serviceWorker'in navigator&&location.protocol.startsWith('http'))navigator.serviceWorker.register('./service-worker.js').catch(()=>{});
loadProject();renderAll();updateUndo();
