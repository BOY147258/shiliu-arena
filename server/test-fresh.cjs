// Run "node server/test-fresh.cjs" from the repository root. No network or accounts.
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
process.chdir(__dirname);
const pool=JSON.parse(fs.readFileSync('keys.json','utf8'));
const raw=fs.readFileSync('room.mjs','utf8').split('async function handle(')[0];
const ctx={crypto:require('node:crypto').webcrypto};
const api=vm.runInNewContext(raw.replace('/* DECK_KEYS */[]',JSON.stringify(pool))+
  '\n;({start,reply,progress,newDeck,groupOf,validMask,equivalentQuestions})',ctx);
const byId=new Map(pool.map(q=>[q[0],q]));
const flat=api.equivalentQuestions.flat();
assert(flat.every(id=>byId.has(id)));
assert.equal(new Set(flat).size,flat.length);
const families=new Set(pool.map(q=>api.groupOf(q[0])));
assert.equal(families.size,988);
assert.equal(pool.length,1100);
const mask=arr=>{
  const bytes=new Uint8Array(525);
  for(const id of arr)bytes[id>>2]|=1<<(id&3);
  return Array.from(bytes,x=>x.toString(16)).join("");
};
assert(!api.validMask('0'.repeat(524)));
assert(!api.validMask('g'.repeat(525)));
const ids=pool.map(q=>q[0]);
for(const only of [0,9,719,2099]){
  const room=[{seen:mask(ids.filter(x=>x!==only&&x%2===0))},{seen:mask(ids.filter(x=>x!==only&&x%2===1))}];
  const deck=api.newDeck([],room);
  if(only===9||only===719)assert.equal(deck.length,0);
  else {assert.equal(deck.length,1);assert.equal(deck[0].qid,only)}
}
const tests=[0,1,511,1089,1098,1099,1100];
for(const used of tests){
  let t=Date.now(),count=0;
  const seed=ids.slice(0,used);
  const seen=new Set(seed.map(api.groupOf));
  const room={players:[0,1].map(k=>({fighter:k,at:t,seen:mask(seed.filter((_,i)=>i%2===k))}))};
  const total=families.size-seen.size;
  while(true){
    api.start(room,t);
    if(room.exhausted){assert.equal(room.phase,'finished');assert.equal(seen.size,families.size);break}
    const size=Math.min(10,families.size-seen.size);
    assert.equal(room.deck.length,size);
    for(let i=0;i<size;i++){
      assert.equal(room.index,i);
      const q=room.deck[i], family=api.groupOf(q.qid);
      assert(!seen.has(family));seen.add(family);
      assert.equal(q.order[q.answer],byId.get(q.qid)[2]);
      const snap=api.reply(room,0,t);
      assert(!('answer' in snap.question));
      assert(!('seen' in snap.players[0]));
      t=room.start+100;
      room.picks=[{option:q.answer,at:t},{option:q.answer,at:t}];
      room.players.forEach(p=>p.at=t);
      api.progress(room,t);assert.equal(room.phase,'review');
      t=room.end+1;api.progress(room,t);count++;
    }
    assert.equal(room.phase,'finished');
    assert.equal(room.log.length,size);
  }
  assert.equal(count,total);
  console.log('PASS',used,'previously shown IDs,',count,'fresh questions with no repeat, then exhausted');
}
