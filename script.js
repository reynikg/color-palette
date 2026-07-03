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

// ---- wave-modulated dot-field background ----
// dots on a grid; radius grows near flowing sine "wave" centerlines (spacing S, amplitude A)
// S=band spacing, A=wave height, spread=fade width, maxR=peak dot size.
function makeWaveBg(){
  const w=innerWidth, h=innerHeight, g=20, S=120, A=120, spread=40, maxR=1.7, minR=0;
  const rand=rng(1337);                                   // fixed seed → stable across resizes
  // layered sines w/ random phases = meandering, non-repeating wave lines
  const ph=[rand()*7,rand()*7,rand()*7], f=[2*Math.PI/340, 2*Math.PI/150, 2*Math.PI/610];
  const waveAt=x=>A*(0.6*Math.sin(x*f[0]+ph[0]) + 0.3*Math.sin(x*f[1]+ph[1]) + 0.25*Math.sin(x*f[2]+ph[2]));
  let dots='';
  for(let x=0;x<w;x+=g){
    const wobble=waveAt(x);
    for(let y=0;y<h;y+=g){
      const k=Math.round((y-wobble)/S);
      const d=Math.abs(y-(k*S+wobble));           // distance to nearest wave line
      const r=(minR+(maxR-minR)*Math.max(0,1-d/spread)) * (0.8+0.4*rand()); // jitter size
      if(r<0.35) continue;
      dots+=`<circle cx='${x}' cy='${y}' r='${r.toFixed(2)}'/>`;
    }
  }
  const svg=`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}'><g fill='#c4c8d0'>${dots}</g></svg>`;
  document.body.style.backgroundImage=`url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
makeWaveBg(); addEventListener('resize', makeWaveBg);

const hex=c=>'#'+[c.r,c.g,c.b].map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
const textColor=c=>(0.299*c.r+0.587*c.g+0.114*c.b)>140?'#111':'#fff';

// ---- state ----
let img=null, pixels=[], palette=[];
const el=id=>document.getElementById(id);

function recompute(){
  if(!pixels.length) return;
  const k=parseInt(el('count-hint').dataset.k,10);
  const seed=parseInt(el('seed').value,10);
  palette=kmeans(pixels, k, seed);
  render();
}

function render(){
  const sw=el('swatches'); sw.innerHTML='';
  palette.forEach(c=>{ const d=document.createElement('div'); d.style.background=hex(c); d.title=hex(c); sw.appendChild(d); });
  el('imgbox').querySelectorAll('.marker').forEach(m=>m.remove());
  palette.forEach(c=>{ const m=document.createElement('div'); m.className='marker';
    m.style.left=(c.nx*100)+'%'; m.style.top=(c.ny*100)+'%'; m.style.background=hex(c); m.title=hex(c);
    el('imgbox').appendChild(m); });
}

function setCount(k){ k=Math.max(5, Math.min(12, k)); el('count-hint').dataset.k=k; el('count-hint').textContent=k+' colors'; el('minus').disabled=(k<=5); el('plus').disabled=(k>=12); }

function loadFile(f){
  if(!f || !f.type.startsWith('image/')) return;
  const url=URL.createObjectURL(f);
  const im=new Image();
  im.onload=()=>{ img=im; el('preview').src=url; el('preview').hidden=false; el('empty').hidden=true;
    pixels=samplePixels(img,200); recompute(); };
  im.src=url;
}

// ---- events ----
el('browse').onclick=()=>el('file').click();
el('file').onchange=e=>loadFile(e.target.files[0]);
el('seed').oninput=recompute;
el('plus').onclick=()=>{ setCount(parseInt(el('count-hint').dataset.k,10)+1); recompute(); };
el('minus').onclick=()=>{ setCount(parseInt(el('count-hint').dataset.k,10)-1); recompute(); };
setCount(5);

// drag & drop onto the stage
const stage=el('stage');
['dragenter','dragover'].forEach(ev=>stage.addEventListener(ev,e=>{ e.preventDefault(); stage.classList.add('drag'); }));
['dragleave','drop'].forEach(ev=>stage.addEventListener(ev,e=>{ e.preventDefault(); if(ev==='drop'||e.target===stage) stage.classList.remove('drag'); }));
stage.addEventListener('drop',e=>loadFile(e.dataTransfer.files[0]));

el('caret').onclick=e=>{ e.stopPropagation(); el('menu').classList.toggle('open'); };
document.onclick=()=>el('menu').classList.remove('open');
el('export-png').onclick=()=>exportPNG();
el('menu').onclick=e=>{ const act=e.target.dataset.act; if(!act) return;
  if(act==='png') exportPNG(); else if(act==='hex') exportHex(); else if(act==='copy') copyHex(); };

function exportHex(){ if(!palette.length) return alert('Load an image first.');
  download(new Blob([palette.map(hex).join('\n')],{type:'text/plain'}),'palette.txt'); }
function copyHex(){ if(!palette.length) return alert('Load an image first.');
  navigator.clipboard.writeText(palette.map(hex).join('\n')).then(()=>alert('Copied '+palette.length+' hex codes.')); }

// PNG: image (with markers) on top, palette + hex below
function exportPNG(){
  if(!img || !palette.length) return alert('Load an image first.');
  const W=1200;
  const imgH=Math.round(W*img.naturalHeight/img.naturalWidth);
  const swatchH=140;
  const c=document.createElement('canvas'); c.width=W; c.height=imgH+swatchH;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#fff'; ctx.fillRect(0,0,c.width,c.height);
  ctx.drawImage(img,0,0,W,imgH);
  palette.forEach(col=>{ const x=col.nx*W, y=col.ny*imgH, rr=14; // ponytail: circle markers in export, on-screen uses CSS pins
    ctx.beginPath(); ctx.arc(x,y,rr,0,7); ctx.fillStyle=hex(col); ctx.fill();
    ctx.lineWidth=4; ctx.strokeStyle='#fff'; ctx.stroke(); });
  const bw=W/palette.length;
  palette.forEach((col,i)=>{ const x=i*bw;
    ctx.fillStyle=hex(col); ctx.fillRect(x,imgH,bw,swatchH);
    ctx.fillStyle=textColor(col); ctx.font='bold 20px -apple-system,Arial,sans-serif'; ctx.textAlign='center';
    ctx.fillText(hex(col), x+bw/2, imgH+swatchH-22); });
  c.toBlob(b=>download(b,'palette.png'));
}

function download(blob,name){ const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000); }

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
