'use strict';
// UI helpers: light/dark theme, SVG charts, toasts, tab memory.
const UI={
 key:'bingo18-theme',
 theme(){return localStorage.getItem(this.key)||'auto'},
 applyTheme(mode){
  const dark=mode==='dark'||(mode==='auto'&&!matchMedia('(prefers-color-scheme: light)').matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
  const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=dark?'#063824':'#f3f8f4';
  const b=document.getElementById('themeToggle');
  if(b){b.textContent={auto:'🌓',dark:'🌙',light:'☀️'}[mode];b.title='Giao diện: '+{auto:'theo hệ thống',dark:'tối',light:'sáng'}[mode];b.setAttribute('aria-label',b.title);}
 },
 cycleTheme(){const order=['auto','light','dark'],next=order[(order.indexOf(this.theme())+1)%3];localStorage.setItem(this.key,next);this.applyTheme(next);this.toast('Giao diện: '+{auto:'theo hệ thống',dark:'tối',light:'sáng'}[next]);},
 toast(msg,warn){
  const box=document.getElementById('toasts');if(!box||!msg)return;
  const el=document.createElement('div');el.className='toast'+(warn?' warn':'');el.setAttribute('role',warn?'alert':'status');el.textContent=msg;
  box.appendChild(el);while(box.children.length>3)box.firstChild.remove();
  setTimeout(()=>{el.classList.add('out');setTimeout(()=>el.remove(),400)},warn?7000:4000);
 },
 svg(w,h,body,label){return `<svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet" class="chart">${body}</svg>`;},
 // Bars with optional expected markers. items: [{label, value, expected?, title?}]
 bars(el,items,{label='Biểu đồ',unit='%',height=180}={}){
  if(!el)return;if(!items.length){el.innerHTML='<p class="subtle">Chưa có dữ liệu.</p>';return;}
  const w=Math.max(320,items.length*36),pad=22,top=12,bh=height-pad-top,max=Math.max(...items.map(i=>Math.max(i.value,i.expected||0)))*1.1||1,bw=w/items.length;
  let s=`<line x1="0" y1="${top+bh}" x2="${w}" y2="${top+bh}" class="axis"/>`;
  items.forEach((it,i)=>{const x=i*bw,hgt=it.value/max*bh,y=top+bh-hgt;
   s+=`<rect x="${x+bw*0.18}" y="${y}" width="${bw*0.64}" height="${Math.max(hgt,0)}" rx="3" class="bar"><title>${esc(it.title||it.label+': '+it.value.toFixed(2)+unit)}</title></rect>`;
   if(it.expected!=null){const ey=top+bh-it.expected/max*bh;s+=`<line x1="${x+bw*0.08}" x2="${x+bw*0.92}" y1="${ey}" y2="${ey}" class="expect"/>`;}
   s+=`<text x="${x+bw/2}" y="${height-6}" text-anchor="middle" class="tick">${esc(it.label)}</text>`;});
  el.innerHTML=this.svg(w,height,s,label);
 },
 // Line chart of a series with a reference value. values: numbers oldest→newest.
 line(el,values,{ref,min=3,max=18,label='Đường',titles=[]}={}){
  if(!el)return;if(values.length<2){el.innerHTML='<p class="subtle">Cần ít nhất 2 kỳ.</p>';return;}
  const w=640,h=170,pad=14,sx=(w-2*pad)/(values.length-1),y=v=>pad+(max-v)/(max-min)*(h-2*pad);
  const pts=values.map((v,i)=>`${(pad+i*sx).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  let s='';for(const g of [min,ref,max])if(g!=null)s+=`<line x1="${pad}" x2="${w-pad}" y1="${y(g)}" y2="${y(g)}" class="${g===ref?'expect':'grid'}"/><text x="2" y="${y(g)-3}" class="tick">${g}</text>`;
  s+=`<polyline points="${pts}" class="trend"/>`;
  values.forEach((v,i)=>{s+=`<circle cx="${pad+i*sx}" cy="${y(v)}" r="3.2" class="${v>=11?'dot hi':'dot lo'}"><title>${esc(titles[i]||String(v))}</title></circle>`});
  el.innerHTML=this.svg(w,h,s,label);
 },
 openTab(name){const b=document.querySelector(`[data-tab="${name}"]`);if(b)b.click();},
 init(){
  this.applyTheme(this.theme());
  matchMedia('(prefers-color-scheme: light)').addEventListener?.('change',()=>{if(this.theme()==='auto')this.applyTheme('auto')});
  document.getElementById('themeToggle').onclick=()=>this.cycleTheme();
  // Remember the last tab and support #hash links.
  document.querySelectorAll('[data-tab]').forEach(b=>b.addEventListener('click',()=>{try{localStorage.setItem('bingo18-tab',b.dataset.tab)}catch{}history.replaceState(null,'','#'+b.dataset.tab);b.scrollIntoView({block:'nearest',inline:'center'});}));
  const start=location.hash.slice(1)||localStorage.getItem('bingo18-tab');if(start&&document.getElementById(start))this.openTab(start);
  // Mirror archive messages as toasts.
  const original=Lab10.showError.bind(Lab10);Lab10.showError=msg=>{original(msg);this.toast(msg,/^(không|chưa|lỗi|kho đã|lưu quá)|thất bại|chưa thành công|chưa hoàn tất|từ chối/i.test(msg))};
 }
};
