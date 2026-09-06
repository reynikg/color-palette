// ---- seeded RNG (mulberry32) ----
function rng(seed){ let s=seed>>>0; return ()=>{ s|=0; s=s+0x6D2B79F5|0; let t=Math.imul(s^s>>>15,1|s); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }

// ---- pull downsampled pixels + their normalized positions from an image ----
function samplePixels(img, maxSide){
  const scale = Math.min(1, maxSide/Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth*scale));
  const h = Math.max(1, Math.round(img.naturalHeight*scale));
  const c = document.createElement('canvas'); c.width=w; c.height=h;
  const ctx = c.getContext('2d', {willReadFrequently:true});
  ctx.drawImage(img,0,0,w,h);
  const data = ctx.getImageData(0,0,w,h).data;
  const px=[];
  for(let y=0;y<h;y++) for(let x=0;x<w;x++){
    const i=(y*w+x)*4;
    if(data[i+3]<128) continue; // skip transparent
    px.push({r:data[i],g:data[i+1],b:data[i+2], nx:(x+0.5)/w, ny:(y+0.5)/h});
  }
  return px;
}

const dist2=(a,b)=>{const dr=a.r-b.r,dg=a.g-b.g,db=a.b-b.b;return dr*dr+dg*dg+db*db;};

// ---- k-means with seeded k-means++ init. Returns [{r,g,b,nx,ny,n}] sorted by cluster size ----
function kmeans(px, k, seed){
  if(px.length===0) return [];
  const rand = rng(seed*2654435761 + k*40503);
  const centers=[ {...px[Math.floor(rand()*px.length)]} ];
  while(centers.length<k){
    let sum=0; const d=px.map(p=>{ let m=Infinity; for(const c of centers){ const v=dist2(p,c); if(v<m)m=v; } sum+=m; return m; });
    if(sum===0){ centers.push({...px[Math.floor(rand()*px.length)]}); continue; }
    let target=rand()*sum, idx=0;
    for(;idx<d.length;idx++){ target-=d[idx]; if(target<=0) break; }
    centers.push({...px[Math.min(idx,px.length-1)]});
  }
  let assign=new Array(px.length).fill(0);
  for(let iter=0; iter<12; iter++){
    let moved=false;
    for(let i=0;i<px.length;i++){ let best=0,bd=Infinity; for(let c=0;c<k;c++){ const v=dist2(px[i],centers[c]); if(v<bd){bd=v;best=c;} } if(assign[i]!==best){assign[i]=best;moved=true;} }
    const acc=Array.from({length:k},()=>({r:0,g:0,b:0,n:0}));
    for(let i=0;i<px.length;i++){ const a=acc[assign[i]],p=px[i]; a.r+=p.r;a.g+=p.g;a.b+=p.b;a.n++; }
    for(let c=0;c<k;c++){ if(acc[c].n){ centers[c].r=acc[c].r/acc[c].n; centers[c].g=acc[c].g/acc[c].n; centers[c].b=acc[c].b/acc[c].n; } }
    if(!moved && iter>0) break;
  }
  const counts=new Array(k).fill(0);
  const repDist=new Array(k).fill(Infinity), rep=new Array(k).fill(null);
  for(let i=0;i<px.length;i++){ const c=assign[i]; counts[c]++; const d=dist2(px[i],centers[c]); if(d<repDist[c]){repDist[c]=d;rep[c]=px[i];} }
  const out=[];
  for(let c=0;c<k;c++){ if(!rep[c]) continue; out.push({ r:Math.round(centers[c].r), g:Math.round(centers[c].g), b:Math.round(centers[c].b), nx:rep[c].nx, ny:rep[c].ny, n:counts[c] }); }
  out.sort((a,b)=>b.n-a.n);
  return out;
}

const el=id=>document.getElementById(id);
const hex=c=>'#'+[c.r,c.g,c.b].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
const pad2=n=>String(n).padStart(2,'0');
const pad3=n=>String(n).padStart(3,'0');

// ---- theme: light is the default ground; explicit choice wins; auto follows the OS ----
const THEMES=['light','dark','auto'];
const SWAP_MS=280;                                  // keep in sync with .theming in styles.css
const reduceMotion=matchMedia('(prefers-reduced-motion:reduce)');
let swapTimer=null;

function readTheme(){ try{ return localStorage.getItem('theme')||'light'; }catch(e){ return 'light'; } }

// Ease the ground swap only. The class is on for the length of the fade and then
// off again, so hover inversions stay instant and mechanical (design.md §5).
function beginSwap(){
  if(reduceMotion.matches) return;
  const root=document.documentElement;
  root.classList.add('theming');
  clearTimeout(swapTimer);
  swapTimer=setTimeout(()=>root.classList.remove('theming'), SWAP_MS+60);
}

function applyTheme(t, animate){
  if(animate) beginSwap();                          // arm the fade before the tokens change
  document.documentElement.dataset.theme=t;
  try{ localStorage.setItem('theme',t); }catch(e){}
  const b=el('theme');
  b.innerHTML='&#9689; '+t;
  b.classList.toggle('on', t!=='light');   // accent once the default ground is overridden
}
el('theme').onclick=()=>applyTheme(THEMES[(THEMES.indexOf(readTheme())+1)%THEMES.length], true);
// in AUTO the OS can flip the ground under us — fade that too
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>{ if(readTheme()==='auto') beginSwap(); });

// ---- wave-modulated dot-field background ----
// dots on a grid; radius grows near flowing sine "wave" centerlines (spacing S, amplitude A)
// S=band spacing, A=wave height, spread=fade width, maxR=peak dot size. Drawn in --line.

// function makeWaveBg(){
//   const w=innerWidth, h=innerHeight, g=20, S=120, A=120, spread=40, maxR=1.7, minR=0;
//   const rand=rng(1337);                                   // fixed seed → stable across resizes
//   // layered sines w/ random phases = meandering, non-repeating wave lines
//   const ph=[rand()*7,rand()*7,rand()*7], f=[2*Math.PI/340, 2*Math.PI/150, 2*Math.PI/610];
//   const waveAt=x=>A*(0.6*Math.sin(x*f[0]+ph[0]) + 0.3*Math.sin(x*f[1]+ph[1]) + 0.25*Math.sin(x*f[2]+ph[2]));
//   let dots='';
//   for(let x=0;x<w;x+=g){
//     const wobble=waveAt(x);
//     for(let y=0;y<h;y+=g){
//       const k=Math.round((y-wobble)/S);
//       const d=Math.abs(y-(k*S+wobble));           // distance to nearest wave line
//       const r=(minR+(maxR-minR)*Math.max(0,1-d/spread)) * (0.8+0.4*rand()); // jitter size
//       if(r<0.35) continue;
//       dots+=`<circle cx='${x}' cy='${y}' r='${r.toFixed(2)}'/>`;
//     }
//   }
//   const svg=`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><g fill='${token('--line')}'>${dots}</g></svg>`;
//   document.body.style.backgroundImage=`url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
// }

// ---- state ----
let img=null, pixels=[], palette=[], k=5;

// terse status line under the palette; reverts after a beat
let statusTimer=null;
function say(msg, revert){
  clearTimeout(statusTimer); el('status').textContent=msg;
  if(revert) statusTimer=setTimeout(()=>{ el('status').textContent=revert; }, 1100);
}
const idle=()=>palette.length ? pad2(palette.length)+' stops · seed '+pad3(el('seed').value)
                              : 'Load an image to build a palette.';

function recompute(){
  el('seed-read').textContent=pad3(el('seed').value);
  if(!pixels.length) return;
  palette=kmeans(pixels, k, parseInt(el('seed').value,10));
  render();
}

function render(){
  const sw=el('swatches'); sw.innerHTML='';
  if(!palette.length){ sw.innerHTML='<div class="void">No read yet</div>'; }
  palette.forEach((c,i)=>{
    const b=document.createElement('button');
    b.className='sw'; b.type='button'; b.title=hex(c)+' — click to copy';
    b.innerHTML=`<div class="chip" style="background:${hex(c)}"></div><div class="cap">${hex(c).slice(1)}</div>`;
    b.onclick=()=>copyOne(c);
    b.onmouseenter=()=>mark(i,true); b.onmouseleave=()=>mark(i,false);
    sw.appendChild(b);
  });

  el('imgbox').querySelectorAll('.marker').forEach(m=>m.remove());
  palette.forEach((c,i)=>{
    const m=document.createElement('div'); m.className='marker'; m.dataset.i=i;
    m.style.left=(c.nx*100)+'%'; m.style.top=(c.ny*100)+'%';
    m.style.background=hex(c); m.title='№'+pad2(i+1)+' '+hex(c);
    el('imgbox').appendChild(m);
  });

  el('pf-right').innerHTML='&#9671; '+pad2(palette.length)+' Stops';
  el('foot-right').textContent='N°'+pad2(palette.length)+pad2(parseInt(el('seed').value,10)%100);
  say(idle());
}
function mark(i,on){
  const m=el('imgbox').querySelector('.marker[data-i="'+i+'"]');
  if(m) m.classList.toggle('on',on);
}

function setCount(n){
  k=Math.max(5, Math.min(12, n));
  el('count').textContent=pad2(k);
  el('minus').disabled=(k<=5); el('plus').disabled=(k>=12);
}

function loadFile(f){
  if(!f || !f.type.startsWith('image/')) return say('Not an image — skipped.', idle());
  const url=URL.createObjectURL(f);
  const im=new Image();
  im.onload=()=>{
    img=im; el('preview').src=url; el('preview').hidden=false; el('empty').hidden=true;
    el('pf-left').innerHTML='Fig.01 &mdash; '+im.naturalWidth+'&times;'+im.naturalHeight+' px';
    pixels=samplePixels(img,200); recompute();
  };
  im.onerror=()=>say('Could not decode that file.', idle());
  im.src=url;
}

// ---- events ----
el('browse').onclick=()=>el('file').click();
el('file').onchange=e=>loadFile(e.target.files[0]);
el('seed').oninput=recompute;
el('reroll').onclick=()=>{ el('seed').value=Math.floor(Math.random()*101); recompute(); };
el('plus').onclick=()=>{ setCount(k+1); recompute(); };
el('minus').onclick=()=>{ setCount(k-1); recompute(); };

// drag & drop onto the plate
const plate=el('plate');
['dragenter','dragover'].forEach(ev=>plate.addEventListener(ev,e=>{ e.preventDefault(); plate.classList.add('drag'); }));
['dragleave','drop'].forEach(ev=>plate.addEventListener(ev,e=>{ e.preventDefault(); if(ev==='drop'||e.target===plate) plate.classList.remove('drag'); }));
plate.addEventListener('drop',e=>loadFile(e.dataTransfer.files[0]));

el('caret').onclick=e=>{ e.stopPropagation(); el('menu').classList.toggle('open'); el('caret').classList.toggle('on'); };
document.onclick=()=>{ el('menu').classList.remove('open'); el('caret').classList.remove('on'); };
el('export-png').onclick=()=>exportPNG();
el('menu').onclick=e=>{ const act=e.target.dataset.act; if(!act) return;
  if(act==='png') exportPNG(); else if(act==='hex') exportHex(); else if(act==='copy') copyHex(); };

function copyOne(c){
  navigator.clipboard.writeText(hex(c)).then(()=>say(hex(c)+' copied ✓', idle()),
                                             ()=>say('Clipboard refused.', idle()));
}
function exportHex(){
  if(!palette.length) return say('No palette — load an image first.', idle());
  download(new Blob([palette.map(hex).join('\n')+'\n'],{type:'text/plain'}),'palette.txt');
  say('Hex list written ✓', idle());
}
function copyHex(){
  if(!palette.length) return say('No palette — load an image first.', idle());
  navigator.clipboard.writeText(palette.map(hex).join('\n'))
    .then(()=>say(pad2(palette.length)+' hex codes copied ✓', idle()),
          ()=>say('Clipboard refused.', idle()));
}

// ---- plate export ------------------------------------------------------
// The plate carries its own bg/ink/acc triple, so it is independent of the UI theme.
const PLATE={bg:'#EFEBE0', ink:'#17160F', dim:'#63604F', acc:'#FF4D00'};

function exportPNG(){
  if(!img || !palette.length) return say('No palette — load an image first.', idle());
  const W=1200, M=40, iw=W-M*2;
  const imgH=Math.round(iw*img.naturalHeight/img.naturalWidth);
  const headH=48, bandH=96, capH=26, footH=88;
  const H=M+headH+16+imgH+20+bandH+capH+20+footH+M;

  const c=document.createElement('canvas'); c.width=W; c.height=H;
  const ctx=c.getContext('2d');
  const txt=(s,x,y,{size=12,color=PLATE.ink,track=1.5,align='left'}={})=>{
    ctx.font=size+'px ui-monospace,"SF Mono",Menlo,Consolas,monospace';
    if('letterSpacing' in ctx) ctx.letterSpacing=track+'px';
    ctx.fillStyle=color; ctx.textAlign=align; ctx.fillText(String(s).toUpperCase(),x,y);
    if('letterSpacing' in ctx) ctx.letterSpacing='0px';
  };
  const rule=(y,x0=M,x1=W-M,w=1)=>{ ctx.strokeStyle=PLATE.ink; ctx.lineWidth=w;
    ctx.beginPath(); ctx.moveTo(x0,y+0.5); ctx.lineTo(x1,y+0.5); ctx.stroke(); };

  ctx.fillStyle=PLATE.bg; ctx.fillRect(0,0,W,H);

  // registration frame + corner crosshairs
  const f=20;
  ctx.strokeStyle=PLATE.ink; ctx.lineWidth=1.25;
  ctx.strokeRect(f+0.5,f+0.5,W-f*2-1,H-f*2-1);
  ctx.lineWidth=0.75;
  [[f,f],[W-f,f],[f,H-f],[W-f,H-f]].forEach(([x,y])=>{
    ctx.beginPath(); ctx.moveTo(x-8,y); ctx.lineTo(x+8,y); ctx.moveTo(x,y-8); ctx.lineTo(x,y+8); ctx.stroke();
  });

  // header band: serial left, title centred, figure right
  let y=M+26;
  txt('N°'+pad2(palette.length)+pad2(parseInt(el('seed').value,10)%100), M, y, {size:11,color:PLATE.dim,track:2});
  txt('Color Palette', W/2, y, {size:13,track:3.5,align:'center'});
  txt('Fig.01', W-M, y, {size:11,color:PLATE.dim,track:2,align:'right'});
  rule(M+headH-8);

  // source image
  const iy=M+headH+16;
  ctx.drawImage(img,M,iy,iw,imgH);
  ctx.strokeStyle=PLATE.ink; ctx.lineWidth=1; ctx.strokeRect(M+0.5,iy+0.5,iw-1,imgH-1);

  // sample markers — square registration marks; exactly one accent (the largest cluster)
  palette.forEach((col,i)=>{
    const x=Math.round(M+col.nx*iw), my=Math.round(iy+col.ny*imgH), s=11;
    ctx.fillStyle=hex(col); ctx.fillRect(x-s,my-s,s*2,s*2);
    ctx.lineWidth=1.5; ctx.strokeStyle=PLATE.ink; ctx.strokeRect(x-s+0.5,my-s+0.5,s*2-1,s*2-1);
    ctx.lineWidth=0.75; ctx.strokeStyle=i===0?PLATE.acc:PLATE.bg;
    ctx.strokeRect(x-s-3.5,my-s-3.5,s*2+7,s*2+7);
    txt('№'+pad2(i+1), x, my-s-9, {size:9,color:i===0?PLATE.acc:PLATE.ink,track:1,align:'center'});
  });

  // palette band + hex captions
  const by=iy+imgH+20, bw=iw/palette.length;
  palette.forEach((col,i)=>{
    const x=M+i*bw;
    ctx.fillStyle=hex(col); ctx.fillRect(x,by,bw,bandH);
    ctx.lineWidth=1; ctx.strokeStyle=PLATE.ink; ctx.strokeRect(x+0.5,by+0.5,bw-1,bandH-1);
    txt(hex(col), x+bw/2, by+bandH+18, {size:11,color:PLATE.dim,track:1.5,align:'center'});
  });

  // footer band: rule, wordmark, spec line, accent square, edition fraction
  const fy=by+bandH+capH+20;
  rule(fy);
  txt('Color Palette', M, fy+40, {size:26,track:9});
  txt('Sys.3 / K-Means / '+pad2(palette.length)+' Stops / Seed '+pad3(el('seed').value),
      M, fy+62, {size:10,color:PLATE.dim,track:2});
  ctx.fillStyle=PLATE.acc; ctx.fillRect(W-M-14,fy+26,14,14);
  txt(pad2(palette.length)+'/12', W-M-24, fy+38, {size:11,color:PLATE.dim,track:2,align:'right'});

  c.toBlob(b=>{ download(b,'palette.png'); say('Plate written ✓', idle()); });
}

function download(blob,name){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); }

// ---- boot ----
applyTheme(readTheme(), false);   // no fade on first paint — the ground is already correct
setCount(5);
el('seed-read').textContent=pad3(el('seed').value);

// ---- self-check (run: index.html?selftest) ----
if(location.search.includes('selftest')){
  const px=[]; const rand=rng(1);
  const blobs=[{r:230,g:20,b:20},{r:20,g:220,b:30},{r:30,g:40,b:230}];
  blobs.forEach((b,bi)=>{ for(let i=0;i<300;i++) px.push({r:b.r+(rand()*20-10),g:b.g+(rand()*20-10),b:b.b+(rand()*20-10),nx:bi/3,ny:0.5}); });
  const a=kmeans(px,3,7), b=kmeans(px,3,7);
  console.assert(a.length===3,'expected 3 clusters');
  console.assert(JSON.stringify(a)===JSON.stringify(b),'kmeans must be deterministic for a seed');
  const near=a.every(c=>blobs.some(t=>dist2(c,t)<40*40));
  console.assert(near,'recovered colors should match the planted blobs');
  console.log('selftest:', a.length===3&&near ? 'PASS':'FAIL', a.map(hex));
}
