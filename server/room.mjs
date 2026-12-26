// Anonymous two-player rounds. Only the current question order is sent during play.
const pool = /* DECK_KEYS */[];
const N=10, LIMIT=20000, AWAY=32000, KEEP=135000;
const id=()=>crypto.randomUUID();
const fail=(code)=>{throw Object.assign(new Error(code),{reason:code})};
function mix(a) {
  for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}
  return a;
}
function newDeck(history) {
  const avoid=new Set(history), result=[];
  const lists=[0,1,2].map(type=>mix(pool.filter(([qid,n,key,diff])=>!avoid.has(qid)&&(type===2?qid>=2000:qid<2000&&diff===type+2))));
  // Six scenarios, three challenging items and a mid-level question, across topics.
  for(const type of [2,0,2,1,2,1,2,2,1,2]){
    const a=lists[type];
    const k=a.findIndex(item=>!result.slice(-4).some(q=>q.stage===item[4])&&(type===2||item[1]===4));
    const [qid,n,correct,,stage]=a.splice(Math.max(0,k),1)[0];
    const order=n===2?[0,1]:mix([0,1,2,3]);
    result.push({qid,stage,order,answer:order.indexOf(correct)});
  }
  return result;
}
function start(r,t){
  r.previous=(r.previous||[]).concat((r.deck||[]).map(q=>q.qid)).slice(-30);
  r.game=id();r.deck=newDeck(r.previous);r.log=[];r.abandoned=null;
  r.players.forEach(p=>{p.points=p.correct=0;p.ready=false});
  next(r,t+3400);
}
function next(r,when){
  r.phase='question';r.index=r.log.length;r.picks=[null,null];r.start=when;r.end=when+LIMIT;
}
function settle(r,t) {
  const q=r.deck[r.index],choice=[],gain=[];
  r.picks.forEach((pick,i)=>{
    choice[i]=pick?pick.option:-1;
    const hit=choice[i]===q.answer;
    gain[i]=hit?100+Math.min(10,Math.ceil((r.end-pick.at)/2000)):0;
    if(hit){r.players[i].points+=gain[i];r.players[i].correct++}
  });
  r.log.push({qid:q.qid,order:q.order,answer:q.answer,choice,gain});
  r.phase="review";r.end=t+(gain.every(Boolean)?2300:6500);
}
function progress(r,t){
  if(r.phase==="waiting"){
    r.players=r.players.filter(p=>t-p.at<AWAY);
    return;
  }
  if(r.phase==="finished")return;
  if(r.phase==="question"&&(r.end<=t||r.picks.every(Boolean)))settle(r,Math.min(t,r.end));
  if(r.phase==="review"&&t>=r.end){
    if(r.log.length===N)r.phase="finished";
    else next(r,r.end+450);
  }
  if(r.phase!=="finished"){
    const out=r.players.findIndex(p=>t-p.at>=AWAY);
    if(out>=0){r.abandoned=out;r.phase="finished";}
  }
}
function reply(r,seat,now){
  const q=r.deck?.[r.index];
  return {now,seat,game:r.game,phase:r.phase,start:r.start,end:r.end,index:r.index,total:N,
    players:r.players.map(p=>({fighter:p.fighter,ready:p.ready,points:p.points,correct:p.correct,online:now-p.at<12000,departed:!!p.departed})),
    locked:r.picks?.map(Boolean),abandoned:r.abandoned,
    question:q?{qid:q.qid,order:q.order}:undefined,
    last:r.phase==="review"?r.log.at(-1):undefined,log:r.phase==="finished"?r.log:undefined};
}
async function handle(db,input){
  const {op,code,key,fighter,game,index,option}=input;
  if(input.v!==2)fail("version");
  if(!/^[0-9]{4}$/.test(code)||typeof code!=="string"||typeof key!=="string"||!/^[a-f0-9]{32}$/.test(key))fail("bad");
  if(!["join","poll","ready","answer","leave","again"].includes(op))fail("bad");
  const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(key));
  const auth=btoa(String.fromCharCode(...new Uint8Array(hash)));
  for(let attempt=0;attempt<9;attempt++){
    const row=await db.prepare('SELECT rev, expires, payload FROM rooms WHERE code=?').bind(code).first();
    const t=Date.now(),live=row&&row.expires>t;
    if(!live&&op!=="join")fail("gone");
    let r=live?JSON.parse(row.payload):{players:[],phase:"waiting",game:id()};
    const before=r.phase;
    progress(r,t);
    let seat=r.players.findIndex(p=>p.auth===auth);
    let changed=!live||before!==r.phase||r.players.length!==2&&r.phase!=="waiting";
    if(r.phase==="waiting"&&live&&JSON.parse(row.payload).players.length!==r.players.length)changed=true;
    if(op==="join"&&seat<0){
      if(r.players.every(p=>t-p.at>=AWAY)&&r.phase==="finished")r={players:[],phase:"waiting",game:id()};
      if(r.phase!=="waiting"||r.players.length>=2)fail("full");
      if(!Number.isInteger(fighter)||fighter<0||fighter>=4)fail("bad");
      seat=r.players.length;
      r.players.push({auth,fighter,ready:false,points:0,correct:0,at:t});changed=true;
    }
    if(seat<0||r.players[seat].departed)fail("gone");
    const player=r.players[seat];
    if(t-player.at>=4800){player.at=t;changed=true}
    const current=game===r.game;
    if(op==="leave"&&current){
      if(r.phase==="waiting")r.players.splice(seat,1);
      else{
        if(r.phase!=="finished"){r.phase="finished";r.abandoned=seat}
        player.departed=true;player.at=0;
        if(r.players.every(p=>p.departed||t-p.at>=AWAY))r.players=[];
      }
      changed=true;
    }else if((op==="ready"&&current&&r.phase==="waiting")||(op==="again"&&current&&r.phase==="finished"&&r.abandoned==null&&!r.players.some(p=>p.departed))){
      player.ready=true;player.at=t;changed=true;
      if(r.players.length===2&&r.players.every(p=>p.ready&&t-p.at<AWAY))start(r,t);
    }else if(op==="answer"&&current&&r.phase==="question"&&r.index===index&&!r.picks[seat]){
      if(t<r.start)fail("early");
      if(!Number.isInteger(option)||option<0||option>=r.deck[index].order.length)fail("bad");
      r.picks[seat]={option,at:t};player.at=t;changed=true;
      progress(r,t);
    }
    if(!changed)return reply(r,seat,t);
    const rev=id(),expires=t+KEEP,payload=JSON.stringify(r);
    // Revision compare-and-swap serializes simultaneous joins and final answers.
    const stmt=!row?db.prepare('INSERT OR IGNORE INTO rooms(code,rev,expires,payload) VALUES(?,?,?,?)').bind(code,rev,expires,payload):
      !r.players.length?db.prepare('DELETE FROM rooms WHERE code=? AND rev=?').bind(code,row.rev):
      db.prepare('UPDATE rooms SET rev=?,expires=?,payload=? WHERE code=? AND rev=?').bind(rev,expires,payload,code,row.rev);
    const written=await stmt.run();
    if(written.meta.changes){
      if(op==="join")await db.prepare("DELETE FROM rooms WHERE expires<=?").bind(t).run();
      return op==="leave"?{left:true}:reply(r,seat,Date.now());
    }
  }
  fail("busy");
}
export default {
  async fetch(req,env){
    const u=new URL(req.url),origin=req.headers.get("Origin");
    const headers={"cache-control":"no-store, max-age=0","Content-Type":"application/json; charset=utf-8","Vary":"Origin","X-Content-Type-Options":"nosniff"};
    const json=(data,status=200)=>new Response(JSON.stringify(data),{headers,status});
    if(u.pathname==="/"&&req.method==="GET")return new Response('<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>石榴体育 2.0</title><body style="color:white;background:#101020;text-align:center;font:18px system-ui;padding:16vh 16px"><h1>石榴体育 2.0</h1><p>双人对战房间服务</p><a style="color:#7df4df" href="https://boy147258.github.io/shiliu-arena/play/">进入竞技大厅</a></body></html>',{headers:{"content-type":"text/html; charset=utf-8"}});
    if(u.pathname!=="/duel")return json({error:"path"},404);
    if(origin&&origin!=="https://boy147258.github.io"&&origin!==u.origin&&!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin))return json({error:"origin"},403);
    if(origin)headers["Access-Control-Allow-Origin"]=origin;
    if(req.method==="OPTIONS")return new Response(null,{status:204,headers:{...headers,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type"}});
    if(req.method!=="POST")return json({service:"shiliu-duo",v:2,count:pool.length});
    if(+(req.headers.get("Content-Length")||0)>1024)return json({error:"bad"},413);
    try{
      const value=await req.text();
      if(value.length>1024)fail("bad");
      return json(await handle(env.DB,JSON.parse(value)));
    }catch(err){
      if(err instanceof SyntaxError||err.reason)return json({error:err.reason||"bad"});
      return json({error:"service"},503);
    }
  }
};
