(function(){
'use strict';
var S={mode:'intra',data:null,deals:null,alerts:JSON.parse(localStorage.getItem('alerts')||'[]'),sel:null,timer:null};
var $=function(id){return document.getElementById(id)};
var inr=function(n){return 'Rs '+Number(n).toLocaleString('en-IN',{maximumFractionDigits:2})};
var esc=function(s){return String(s==null?'':s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};

function cfg(){return{acct:+$('acct').value,maxloss:+$('maxloss').value,maxtrades:+$('maxtrades').value,dayloss:+$('dayloss').value,minrr:+$('minrr').value}}

/* Budget Manager: size the position so a stop-out never loses more than max loss */
function size(sig){
  var c=cfg(),risk=Math.abs(sig.entry-sig.stop);
  if(!risk)return{qty:0,cost:0,loss:0};
  var qty=Math.floor(c.maxloss/risk);
  var cap=Math.floor(c.acct/sig.entry);
  if(qty>cap)qty=cap;
  return{qty:qty,cost:qty*sig.entry,loss:qty*risk};
}

/* Risk Manager: PASS or BLOCK with the reason */
function risk(sig,sz){
  var c=cfg(),why=[];
  var rr=Math.abs(sig.target-sig.entry)/Math.abs(sig.entry-sig.stop);
  if(sz.qty<1)why.push('Position size is zero for your max loss');
  if(rr<c.minrr)why.push('Reward to risk '+rr.toFixed(2)+' is below '+c.minrr);
  if(sz.cost>c.acct)why.push('Cost is above your account size');
  if(sz.loss>c.maxloss)why.push('Loss at stop is above your max loss');
  if(S.mode==='intra'){
    var d=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Kolkata'}));
    var m=d.getHours()*60+d.getMinutes();
    if(m<9*60+30||m>14*60+45)why.push('Outside the entry window (9:30 to 14:45 IST)');
  }
  return{ok:why.length===0,why:why,rr:rr};
}

function card(sig){
  var sz=size(sig),rk=risk(sig,sz);
  var cls=sig.state==='triggered'?(sig.side==='BUY'?'buy':'sell'):'wait';
  var el=document.createElement('div');el.className='card';
  el.innerHTML='<div class="row"><span class="sym">'+esc(sig.symbol)+'</span><span class="pill '+cls+'">'+esc(sig.side)+' - '+esc(sig.state.toUpperCase())+'</span></div>'+
  '<div class="grid"><span>Entry</span><span>'+inr(sig.entry)+'</span><span>Stop</span><span>'+inr(sig.stop)+'</span><span>Target</span><span>'+inr(sig.target)+'</span><span>R:R</span><span>'+rk.rr.toFixed(2)+'</span><span>Qty</span><span>'+sz.qty+'</span><span>Max loss</span><span>'+inr(sz.loss)+'</span></div>'+
  '<div class="why"><b>Why:</b> '+esc(sig.reason)+'</div>'+
  (sig.tm?'<div class="why" style="margin-top:6px"><b>Time Machine:</b> target first '+sig.tm.tp+'%, stop first '+sig.tm.sl+'%, still open '+sig.tm.open+'%. Past days the setup fired: '+esc(sig.tm.hist)+' '+esc(sig.tm.verdict)+'</div>':'')+
  '<div class="why" style="margin-top:6px"><b>Risk check:</b> '+(rk.ok?'<span style="color:var(--bull)">PASS</span>':'<span style="color:var(--bear)">BLOCK</span> '+esc(rk.why.join('; ')))+'</div>'+
  '<div class="btns"><button data-a="ticket">Ticket</button><button data-a="alert">Set alerts</button></div>';
  el.querySelector('[data-a=ticket]').onclick=function(){showTicket(sig,sz,rk)};
  el.querySelector('[data-a=alert]').onclick=function(){addAlerts(sig)};
  return el;
}

/* Broker view: shows the order in plain words. It never sends anything. */
function showTicket(sig,sz,rk){
  S.sel=sig;
  setTab('plan');
  $('ticket').innerHTML='<div class="card"><div class="sym">Order ticket (not sent)</div><div class="why" style="margin:8px 0">'+
  (rk.ok?'Risk check passed.':'Blocked: '+esc(rk.why.join('; ')))+'</div><div class="grid"><span>Action</span><span>'+esc(sig.side)+' '+sz.qty+' '+esc(sig.symbol)+'</span><span>Entry</span><span>'+inr(sig.entry)+'</span><span>Stop-loss</span><span>'+inr(sig.stop)+'</span><span>Target</span><span>'+inr(sig.target)+'</span><span>Cost</span><span>'+inr(sz.cost)+'</span></div>'+
  '<div class="note">This site cannot place orders. If you decide to trade, enter this yourself in your broker app, with the stop-loss, and square off intraday trades before the close.</div></div>';
}

/* Alerts */
function addAlerts(sig){
  var base={symbol:sig.symbol,side:sig.side,done:false};
  S.alerts.push(Object.assign({kind:'stop',price:sig.stop},base));
  S.alerts.push(Object.assign({kind:'target',price:sig.target},base));
  if(S.mode==='intra')S.alerts.push(Object.assign({kind:'flat',price:0},base));
  save();renderAlerts();
}
function save(){localStorage.setItem('alerts',JSON.stringify(S.alerts))}
function checkAlerts(){
  if(!S.data)return;
  var px={};S.data.quotes.forEach(function(q){px[q.symbol]=q.price});
  var d=new Date(new Date().toLocaleString('en-US',{timeZone:'Asia/Kolkata'}));
  var m=d.getHours()*60+d.getMinutes();
  S.alerts.forEach(function(a){
    if(a.done)return;
    var p=px[a.symbol],hit=false;
    if(a.kind==='flat'){hit=m>=15*60+15}
    else if(p!=null){
      var long=a.side==='BUY';
      hit=a.kind==='stop'?(long?p<=a.price:p>=a.price):(long?p>=a.price:p<=a.price);
    }
    if(hit){a.done=true;a.at=new Date().toLocaleTimeString('en-IN');
      try{navigator.vibrate&&navigator.vibrate([200,100,200])}catch(e){}}
  });
  save();renderAlerts();
}
function renderAlerts(){
  var h='<div class="card"><div class="sym">Alerts</div>';
  if(!S.alerts.length)h+='<div class="why" style="margin-top:6px">No alerts yet. Open a signal and tap Set alerts.</div>';
  S.alerts.forEach(function(a){
    h+='<div class="row" style="margin-top:8px"><span>'+esc(a.symbol)+' '+esc(a.kind)+(a.price?' '+inr(a.price):' (3:15 PM)')+'</span><span class="pill '+(a.done?'sell':'wait')+'">'+(a.done?'RANG '+esc(a.at):'WATCHING')+'</span></div>';
  });
  h+='<div class="btns"><button id="clrA">Clear all</button></div><div class="note">Alerts only work while this page is open on your phone.</div></div>';
  $('tab-alerts').innerHTML=h;
  var b=$('clrA');if(b)b.onclick=function(){S.alerts=[];save();renderAlerts()};
}

/* Tabs */
function setTab(t){
  ['scan','news','plan','alerts','deals'].forEach(function(k){$('tab-'+k).classList.toggle('hide',k!==t)});
  document.querySelectorAll('nav button').forEach(function(b){b.classList.toggle('on',b.dataset.t===t)});
}
document.querySelectorAll('nav button').forEach(function(b){b.onclick=function(){setTab(b.dataset.t)}});

/* Mode switch */
function setMode(m){S.mode=m;$('mIntra').classList.toggle('on',m==='intra');$('mSwing').classList.toggle('on',m==='swing');load();startTimer()}
$('mIntra').onclick=function(){setMode('intra')};
$('mSwing').onclick=function(){setMode('swing')};
['acct','maxloss','maxtrades','dayloss','minrr'].forEach(function(id){$(id).onchange=render});

function render(){
  var d=S.data;if(!d)return;
  var line=(S.mode==='intra'?'Intraday, 15 minute candles':'Swing, daily candles')+' - '+d.scanned+' stocks scanned - data '+d.asof;
  var u=d.universe;
  if(u){
    var ch=u.changes||{added:[],removed:[]};
    line+=' - Nifty 200 list: '+u.count+' stocks ('+u.source+')';
    if((ch.added&&ch.added.length)||(ch.removed&&ch.removed.length)){
      line+=' - Changed '+ch.on+': added '+((ch.added||[]).join(', ')||'none')+'; removed '+((ch.removed||[]).join(', ')||'none');
    }
  }
  $('status').textContent=line;
  var s=$('tab-scan');s.innerHTML='';
  if(d.scanned<100){s.innerHTML='<div class="card"><div class="why"><b>Warning:</b> only '+d.scanned+' of the Nifty 200 stocks could be read. The data was thin, so do not trade on this scan.</div></div>'}
  if(!d.signals.length){s.insertAdjacentHTML('beforeend','<div class="card"><div class="why">No setups right now. That is normal. Waiting is a valid trade.</div></div>')}
  d.signals.forEach(function(g){s.appendChild(card(g))});
  var n=$('tab-news');n.innerHTML='';
  (d.news||[]).forEach(function(x){n.insertAdjacentHTML('beforeend','<div class="card"><div class="sym">'+esc(x.symbol)+'</div><div class="why">'+esc(x.title)+'<br>'+esc(x.time)+(x.tag?' - '+esc(x.tag):'')+'</div></div>')});
  if(!(d.news||[]).length)n.innerHTML='<div class="card"><div class="why">No fresh headlines on the stocks with signals.</div></div>';
}

function renderDeals(){
  var el=$('tab-deals'),d=S.deals;
  if(!d){el.innerHTML='<div class="card"><div class="why">Could not load deals. No data is shown rather than wrong data.</div></div>';return}
  var h='<div class="card"><div class="why">Deals for '+esc(d.asof||'unknown date')+' - bulk file: '+esc(d.status.bulk)+' - block file: '+esc(d.status.block)+'. Showing the top 60 of '+d.count+'. Nifty 200 stocks first.</div></div>';
  d.deals.forEach(function(x){
    h+='<div class="card"><div class="row"><span class="sym">'+esc(x.symbol)+(x.nifty200?' - Nifty 200':'')+'</span><span class="pill '+(x.kind==='BUY'?'buy':'sell')+'">'+esc(x.type)+' '+esc(x.kind)+'</span></div>'+
    '<div class="why">'+esc(x.client)+'<br>Qty '+Number(x.qty).toLocaleString('en-IN')+' at '+inr(x.price)+' = '+inr(x.value)+(x.churn?'<br><b>Same client bought and sold today. Likely day-trading churn, not a view.</b>':'')+'</div></div>';
  });
  el.innerHTML=h;
}

function load(){
  $('status').textContent='Scanning Nifty 200...';
  fetch('/api/scan?mode='+S.mode).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})
  .then(function(j){S.data=j;render();checkAlerts()})
  .catch(function(e){$('status').textContent='Could not load data ('+e.message+').';$('tab-scan').innerHTML='<div class="card"><div class="why">The scan failed. No fake prices are shown. Check your connection and try again.</div></div>'});
  fetch('/api/deals').then(function(r){if(!r.ok)throw new Error(r.status);return r.json()})
  .then(function(j){S.deals=j;renderDeals()})
  .catch(function(){S.deals=null;renderDeals()});
}

function startTimer(){
  if(S.timer)clearInterval(S.timer);
  S.timer=setInterval(load,S.mode==='intra'?60000:300000);
}

renderAlerts();load();startTimer();
})();
