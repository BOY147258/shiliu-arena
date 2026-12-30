(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const api = window.ARENA_METRICS || {};
  const origin = "https://lthzpjiykazozpryozut.supabase.co";
  const questions = window.ARENA_QUESTIONS || {};
  const modes = {
    classic:"经典对战",race:"极速赛车",tactical:"战术行动（含三角洲）",moba:"推塔对线",duo:"双人对战",
    daily:"每日挑战",rush:"限时突袭",advanced:"进阶挑战",wrong:"错题复习",task:"教师任务"
  };
  const num = n => Number(n).toLocaleString("zh-CN");
  const count = n => Number.isFinite(Number(n)) && Number(n)>0 ? Math.floor(Number(n)) : 0;
  const percent = q => (100*q.wrong/q.attempts).toFixed(1)+"%";
  const dayMs = 86400000;
  const Beijing = ms => new Date(ms + 8*3600000).toISOString();
  const today = () => Beijing(Date.now()).slice(0,10);
  const shift = (day,n) => new Date(Date.parse(day+"T00:00:00Z")+n*dayMs).toISOString().slice(0,10);
  const stamp = day => day.slice(5).replace("-","/");
  function el(tag,value,style) {
    const node=document.createElement(tag);
    if(value!==undefined) node.textContent=value;
    if(style) node.className=style;
    return node;
  }
  function row(...fields) {
    const tr=el("tr");
    for(const field of fields) {
      const cell=el("td");
      cell.append(field);
      tr.append(cell);
    }
    return tr;
  }
  function time(ms) {
    const s=Math.round(ms/1000);
    if(ms>0 && !s) return "<1秒";
    if(s<60) return s+"秒";
    if(s<3600) return Math.floor(s/60)+"分"+s%60+"秒";
    return Math.floor(s/3600)+"小时"+Math.floor(s%3600/60)+"分";
  }
  let token="", expires=0, expiryTimer, generation=0, pending;
  let report=null, end=0;
  const fail=message=>{throw new Error(message)};
  const expired=()=>!token||Date.now()>=expires;
  function menu(open) {
    $("options").hidden=!open;
    $("export").setAttribute("aria-expanded",String(open));
  }
  async function send(path,body,bearer="") {
    const headers={apikey:api.key,"Content-Type":"application/json"};
    if(bearer) headers.Authorization="Bearer "+bearer;
    const controller=new AbortController();
    pending=controller;
    const timer=setTimeout(()=>controller.abort(),15000);
    try {
      const r=await fetch(origin+path,{
        method:"POST",headers,body:JSON.stringify(body),cache:"no-store",credentials:"omit",
        referrerPolicy:"no-referrer",redirect:"error",signal:controller.signal
      });
      if(!r.ok) fail(String(r.status));
      return await r.json();
    } finally {
      clearTimeout(timer);
      if(pending===controller) pending=null;
    }
  }
  function forget() {
    report=null;
    $("plot").onkeydown=null;
    $("plot").removeAttribute("tabindex");
    $("reports").hidden=true;
    $("export").disabled=true;
    menu(false);
    for(const id of ["people","duration","active","runs","opens","hardRows","days","plot","cursor","range","bars","stamp","status"]) $(id).replaceChildren();
    $("dates").open=false;
    $("status").hidden=true;
  }
  function lock(message="",revoke=false) {
    generation++;
    clearTimeout(expiryTimer);
    if(pending) pending.abort();
    const previous=token;
    token="";expires=0;
    forget();
    $("panel").hidden=$("logout").hidden=true;
    $("gate").hidden=false;
    $("period").value="0";
    $("authForm").reset();
    $("signin").textContent="登录并查看数据";
    $("signin").disabled=false;
    $("loginNotice").textContent=message;
    if(revoke&&previous) {
      fetch(origin+"/auth/v1/logout?scope=local",{
        method:"POST",headers:{apikey:api.key,Authorization:"Bearer "+previous},
        credentials:"omit",cache:"no-store",keepalive:true,redirect:"error",referrerPolicy:"no-referrer"
      }).catch(()=>{ /* The current page has already discarded the session. */ });
    }
  }
  function onExpiry() { lock("登录已过期，请重新登录。"); }
  $("authForm").addEventListener("submit",async e=>{
    e.preventDefault();
    if($("signin").disabled||token) return;
    const seq=++generation;
    $("signin").disabled=true;
    $("signin").textContent="正在验证…";
    $("loginNotice").textContent="";
    try {
      const request=send("/auth/v1/token?grant_type=password",{email:$("email").value.trim(),password:$("password").value});
      $("password").value="";
      const auth=await request;
      if(seq!==generation)return;
      const until=Math.min(Number(auth.expires_at||Infinity)*1000,Date.now()+Number(auth.expires_in||3600)*1000);
      if(!auth.access_token||!Number.isFinite(until)||until<=Date.now()) fail("401");
      token=auth.access_token;
      expires=until;
      expiryTimer=setTimeout(onExpiry,expires-Date.now());
      $("email").value="";
      $("signin").textContent="正在读取统计…";
      await load();
    } catch(err) {
      if(seq!==generation)return;
      const problem=err.message;
      $("loginNotice").textContent=problem==="429"?"尝试过于频繁，请稍后再试。":
        ["400","401","403","422"].includes(problem)?"登录失败，请检查管理员邮箱和密码。":"无法连接登录服务，请检查网络后重试。";
      $("signin").disabled=false;
      $("signin").textContent="登录并查看数据";
    }
  });
  $("logout").onclick=()=>lock("",true);
  window.addEventListener("pagehide",()=>{if(token||pending) lock("",true)});
  document.addEventListener("visibilitychange",()=>{if(token&&expired())onExpiry()});
  window.addEventListener("pageshow",()=>{if(token&&expired())onExpiry()});

  function normalize(data,period) {
    if(!data||!Array.isArray(data.daily)||!Array.isArray(data.modes)||!Array.isArray(data.hardest)||
      ["users","active_users","avg_ms","opens","runs"].some(k=>!(k in data))) fail("format");
    const daily=[], byDay=new Map();
    const last=today();
    for(const item of data.daily) {
      const day=item.day;
      if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||day<"2020-01-01"||day>last)continue;
      byDay.set(day,{day,users:count(item.users),opens:count(item.opens),active_ms:count(item.active_ms)});
    }
    const first=period?shift(last,1-period):[...byDay.keys()].sort()[0];
    for(let day=first;day&&day<=last;day=shift(day,1))
      daily.push(byDay.get(day)||{day,users:0,opens:0,active_ms:0});
    const byMode=new Map(data.modes.map(x=>[x.mode,x]));
    const usage=Object.keys(modes).map(key=>{
      const source=byMode.get(key)||{};
      return {name:modes[key],uses:count(source.uses),clicks:count(source.clicks)};
    }).sort((a,b)=>b.uses-a.uses||b.clicks-a.clicks);
    const hardest=[];
    for(const item of data.hardest.slice(0,20)) {
      const id=Number(item.qid),attempts=count(item.attempts);
      if(item.qid==null||!Number.isInteger(id)||id<0||!attempts)continue;
      hardest.push({id,stem:questions[id]||"本版题库未收录此题",wrong:Math.min(attempts,count(item.wrong)),attempts});
    }
    return {users:count(data.users),active:count(data.active_users),avg:count(data.avg_ms),
      runs:count(data.runs),opens:count(data.opens),daily,usage,hardest,first,last};
  }
  async function load(){
    if(expired())return onExpiry();
    const seq=++generation, period=Number($("period").value);
    forget();
    $("period").disabled=$("reload").disabled=true;
    $("stamp").textContent="正在更新数据…";
    try {
      const data=await send("/rest/v1/rpc/arena_report",period?{days_back:period}:{},token);
      if(seq!==generation)return;
      if(expired())return onExpiry();
      report=normalize(data,period);
      const opening=$("panel").hidden;
      $("gate").hidden=true;
      $("panel").hidden=$("logout").hidden=$("reports").hidden=false;
      $("stamp").textContent="更新于 "+Beijing(Date.now()).slice(0,16).replace("T"," ")+" · 北京时间";
      $("people").textContent=num(report.users);
      $("opens").textContent=num(report.opens);
      $("runs").textContent=num(report.runs);
      $("activation").textContent=report.users?"有时长 "+report.active+" 人 · "+(report.active/report.users*100).toFixed(1)+"%（浏览器去重）":"按浏览器随机编号去重";
      $("perRun").textContent=report.runs?"总时长 ÷ 开局数 ≈ "+time(report.daily.reduce((a,d)=>a+d.active_ms,0)/report.runs):"续关与重连不重复计数";
      $("active").textContent="按 "+num(report.active)+" 名实际游玩用户计算";
      const parts=report.active?time(report.avg).split(/(小时|秒|分)/):["—"];
      $("duration").replaceChildren(...parts.map((s,i)=>i%2?el("small",s):s));
      drawBars();
      drawRank();
      end=report.daily.length;
      drawChart();
      $("export").disabled=false;
      if(opening)$("heading").focus();
    } catch(err) {
      if(seq!==generation)return;
      if(err.message==="401")return onExpiry();
      if(err.message==="403")return lock("此账号没有管理员权限。",true);
      const msg=err.message==="format"?"统计数据格式不匹配，请联系维护者。":"读取统计失败，请检查网络和项目配置后重试。";
      if($("panel").hidden)return lock(msg,true);
      forget();
      $("status").textContent=msg;
      $("status").hidden=false;
    } finally {
      if(seq===generation)$("period").disabled=$("reload").disabled=false;
    }
  }
  $("period").onchange=load;
  $("reload").onclick=load;

  function drawBars(){
    const node=$("bars");
    const head=el("div",undefined,"bar top");
    head.append(el("span","版面"),el("span"),el("span","开局"),el("span","点击"));
    node.append(head);
    const max=Math.max(...report.usage.map(m=>m.uses),1);
    for(const m of report.usage) {
      const line=el("div",undefined,"bar"), bar=el("progress");
      bar.max=max;bar.value=m.uses;
      bar.setAttribute("aria-hidden","true");
      line.append(el("span",m.name),bar,el("b",num(m.uses)),el("span",num(m.clicks)));
      node.append(line);
    }
  }
  function drawRank(){
    $("ranking").hidden=!report.hardest.length;
    $("emptyRank").hidden=!!report.hardest.length;
    report.hardest.forEach((q,i)=>{
      $("hardRows").append(row(el("span",i+1,"number"),"#"+q.id,q.stem,num(q.wrong),num(q.attempts),percent(q)));
    });
  }
  const windowSize=()=> $("plot").clientWidth < 450 ? 14 : 30;
  $("previous").onclick=()=>{end=Math.max(1,end-windowSize());drawChart()};
  $("next").onclick=()=>{end=Math.min(report.daily.length,end+windowSize());drawChart()};
  function vector(tag,properties) {
    const svg=document.createElementNS("http://www.w3.org/2000/svg",tag);
    Object.entries(properties).forEach(([key,value])=>svg.setAttribute(key,value));
    return svg;
  }
  function drawChart(){
    if(!report)return;
    const plot=$("plot"),w=plot.clientWidth,h=plot.clientHeight;
    if(!w||!h)return;
    plot.onkeydown=null;
    plot.removeAttribute("tabindex");
    const from=Math.max(0,end-windowSize()), days=report.daily.slice(from,end);
    $("previous").disabled=from===0;
    $("next").disabled=end>=report.daily.length;
    $("days").replaceChildren();
    $("cursor").replaceChildren();
    $("dates").hidden=!days.length;
    $("range").textContent=days.length?days[0].day+" 至 "+days[days.length-1].day:"";
    if(!days.length){plot.textContent="还没有使用记录";return}
    for(const d of days)$("days").append(row(d.day,num(d.users),num(d.opens),time(d.active_ms)));
    const svg=vector("svg",{viewBox:"0 0 "+w+" "+h,width:w,height:h,role:"group","aria-label":"每日匿名用户数，可用左右方向键查看"});
    const high=Math.max(1,...days.map(d=>d.users));
    const unit=10**Math.floor(Math.log10(high/4));
    const gap=Math.max(1,Math.ceil(high/4/unit)*unit);
    const max=gap*4;
    const left=13+num(max).length*8,right=w-23,bottom=h-30,top=15;
    const step=(right-left)/Math.max(days.length-1,1);
    const x=i=>days.length===1?(right+left)/2:left+i*step;
    const y=v=>bottom-(bottom-top)*v/max;
    for(let value=0;value<=max;value+=gap) {
      svg.append(vector("line",{x1:left,x2:right,y1:y(value),y2:y(value),stroke:"#343449","stroke-dasharray":"4 5"}));
      const label=vector("text",{x:left-10,y:y(value)+5,"text-anchor":"end"});
      label.textContent=num(value);svg.append(label);
    }
    const labels=Math.min(days.length,Math.max(2,Math.floor((right-left)/66)+1));
    for(let j=0;j<labels;j++){
      const i=Math.round(j*(days.length-1)/Math.max(1,labels-1));
      const label=vector("text",{x:x(i),y:h-5,"text-anchor":"middle"});
      label.textContent=stamp(days[i].day);svg.append(label);
    }
    const points=days.map((d,i)=>x(i)+","+y(d.users)).join(" ");
    svg.append(vector("polygon",{points:x(0)+","+bottom+" "+points+" "+x(days.length-1)+","+bottom,fill:"url(#underLine)"}));
    svg.append(vector("polyline",{points,fill:"none",stroke:"#b79cff","stroke-width":3,"stroke-linejoin":"round"}));
    const marker=vector("line",{y1:top,y2:bottom,stroke:"#ad8aff","stroke-dasharray":"3 3"});
    const dot=vector("circle",{r:5,stroke:"#cebaff","stroke-width":3,fill:"#6542cf"});
    svg.append(marker,dot);
    let index=days.length-1;
    function select(i){
      index=Math.max(0,Math.min(i,days.length-1));
      const d=days[index];
      for(const k of ["x1","x2"])marker.setAttribute(k,x(index));
      dot.setAttribute("cx",x(index));dot.setAttribute("cy",y(d.users));
      $("cursor").replaceChildren(el("span",stamp(d.day)),el("b",num(d.users)+" 人"),el("span",num(d.opens)+" 次打开"),el("span","共玩 "+time(d.active_ms)));
    }
    select(index);
    const hit=vector("rect",{x:0,y:0,width:w,height:h,fill:"transparent",class:"hit"});
    hit.addEventListener("pointermove",event=>select(Math.round((event.clientX-svg.getBoundingClientRect().left-left)/step)));
    hit.addEventListener("click",event=>select(Math.round((event.clientX-svg.getBoundingClientRect().left-left)/step)));
    svg.append(hit);
    plot.tabIndex=0;
    plot.onkeydown=e=>{
      if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
        e.preventDefault();select(index+(e.key==="ArrowRight"?1:-1));
      }
    };
    plot.replaceChildren(svg);
  }
  if(window.ResizeObserver)new ResizeObserver(drawChart).observe($("plot"));
  else window.addEventListener("resize",drawChart);

  function csvCell(value){
    let s=String(value??"");
    if(/^[\s\uFEFF]*[=+@\-＝＋＠－]|^[\t\r\n]/.test(s))s="'"+s;
    return '"'+s.replace(/"/g,'""')+'"';
  }
  function download(name){
    if(expired())return onExpiry();
    const r=report;
    if(!r)return;
    const sets={
      summary:[["开始日期","结束日期","匿名用户数","实际游玩人数","人均游玩时长（秒）","实际开局数","游戏打开次数"],
        [r.first||"",r.last,r.users,r.active,r.active?(r.avg/1000).toFixed(3):"",r.runs,r.opens]],
      daily:[["日期（北京时间）","使用人数","打开次数","游玩总时长（秒）"],...r.daily.map(d=>[d.day,d.users,d.opens,(d.active_ms/1000).toFixed(3)])],
      modes:[["版面","实际开局次数","版面点击次数"],...r.usage.map(m=>[m.name,m.uses,m.clicks])],
      hardest:[["排名","题号","题目","答错次数","作答次数","错误率"],...r.hardest.map((q,i)=>[i+1,q.id,q.stem,q.wrong,q.attempts,percent(q)])]
    };
    const labels={all:"全部报表",daily:"每日使用人数",modes:"版面使用次数",hardest:"高错题排行"};
    const rows=name==="all"?[...sets.summary,[],...sets.daily,[],...sets.modes,[],...sets.hardest]:sets[name];
    const csv=rows.map(cells=>cells.map(csvCell).join(",")).join("\r\n");
    const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
    const a=el("a");
    a.href=url;a.download="石榴体育-"+labels[name]+"-"+(r.first||"全部")+"至"+r.last+".csv";
    document.body.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }
  $("export").onclick=()=>menu($("options").hidden);
  $("options").onclick=e=>{
    const button=e.target.closest("button[data-file]");
    if(button){menu(false);download(button.dataset.file)}
  };
  document.addEventListener("click",e=>{if(!e.target.closest(".downloads"))menu(false)});
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("options").hidden){menu(false);$("export").focus()}});
  if(api.url!==origin||!/^sb_publishable_[\w-]+$/.test(api.key)||window.top!==window.self) {
    $("loginNotice").textContent="请在独立窗口打开已配置的管理页。";
    return;
  }
  $("signin").disabled=false;
})();
