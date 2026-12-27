// Optional, write-only statistics. No game state, account or room data is serialized.
(function () {
  "use strict";
  if (location.origin !== "https://boy147258.github.io" || window.SHILIU_LAN) return;
  const config = window.ARENA_METRICS;
  if (!config || !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(config.url) ||
      !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(config.key) ||
      !window.crypto || !crypto.getRandomValues || !window.fetch || !window.attachArenaMetrics) return;

  const endpoint = config.url.replace(/\/$/, "") + "/rest/v1/arena_events";
  const idKey = "shiliu.stats.visitor", prefix = "shiliu.stats.pending.";
  const modes = ["classic", "race", "tactical", "moba", "rush", "duo", "daily", "advanced", "wrong", "task"];
  const plays = modes.slice(0, 6), kinds = ["open", "select", "start", "answer", "heartbeat", "finish"];
  const results = ["win", "loss", "draw", "complete"];
  const oneDay = 86400000, beat = 30000, limit = 180;
  const validId = x => typeof x === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(x);
  const whole = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
  function uid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, x => ("0" + x.toString(16)).slice(-2)).join("");
    return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-");
  }
  function read(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  }
  function write(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (_) { /* Storage can be disabled. The in-memory queue still works. */ }
  }
  function visitorId() {
    let id = read(idKey);
    if (!validId(id)) { id = uid(); write(idKey, id); }
    return id;
  }
  function pendingKeys() {
    try { return Object.keys(localStorage).filter(key => key.startsWith(prefix)); }
    catch (_) { return []; }
  }

  // Every batch has the same columns. Revalidate cached data before retrying it.
  const empty = {
    event_id: null, visitor_id: null, run_id: null, occurred_at: null,
    kind: null, mode: null, play_mode: null, qid: null, correct: null,
    timed_out: null, answer_ms: null, active_ms: null, duration_ms: null,
    outcome: null, correct_count: null, total_count: null
  };
  const columns = Object.keys(empty);
  function valid(row) {
    if (!row || !validId(row.event_id) || row.visitor_id !== visitor || !kinds.includes(row.kind)) return false;
    if (Object.keys(row).length !== columns.length || !columns.every(k => Object.prototype.hasOwnProperty.call(row, k))) return false;
    const when = Date.parse(row.occurred_at);
    if (!Number.isFinite(when) || new Date(when).toISOString() !== row.occurred_at ||
        when < Date.now() - 7 * oneDay || when > Date.now() + oneDay) return false;
    if (row.kind !== "open" ? !modes.includes(row.mode) : row.mode !== null) return false;
    if (row.kind === "open" || row.kind === "select") {
      if (row.run_id !== null || row.play_mode !== null) return false;
    } else if (!validId(row.run_id) || !plays.includes(row.play_mode)) return false;
    if (row.kind === "answer") {
      if (!whole(row.qid, 2099) || typeof row.correct !== "boolean" || typeof row.timed_out !== "boolean" ||
          (row.correct && row.timed_out) || !(row.answer_ms === null || whole(row.answer_ms, 30000))) return false;
    } else if ([row.qid, row.correct, row.timed_out, row.answer_ms].some(v => v !== null)) return false;
    if (row.kind === "finish" || row.kind === "heartbeat") {
      if (!whole(row.active_ms, oneDay)) return false;
    } else if (row.active_ms !== null) return false;
    if (row.kind === "finish") {
      return whole(row.duration_ms, oneDay) && results.includes(row.outcome) &&
             whole(row.total_count, 1100) && whole(row.correct_count, row.total_count);
    }
    return [row.outcome, row.duration_ms, row.correct_count, row.total_count].every(v => v === null);
  }

  let visitor = null, queue = [], retry = 0, alarm = 0, inFlight = false, controller = null, singles = 0;
  function trimQueue() {
    while (queue.length > limit) write(prefix + queue.shift().event_id, null);
  }
  function recover() {
    for (const key of pendingKeys()) {
      let row;
      try { row = JSON.parse(read(key)); } catch (_) {}
      if (valid(row) && key === prefix + row.event_id) queue.push(row);
      else write(key, null);
    }
    queue.sort((a,b) => a.occurred_at.localeCompare(b.occurred_at));
    trimQueue();
  }
  function schedule(ms) {
    if (!alarm && !inFlight && queue.length && visitor) alarm = setTimeout(flush, ms);
  }
  async function flush() {
    clearTimeout(alarm);
    alarm = 0;
    if (!visitor || !queue.length || inFlight || navigator.onLine === false) return;
    const batch = queue.slice(0, singles ? 1 : 16), owner = visitor;
    inFlight = true;
    let timer;
    try {
      controller = window.AbortController ? new AbortController() : null;
      if (controller) timer = setTimeout(() => { if (controller) controller.abort(); }, 10000);
      const response = await fetch(endpoint, {
        method: "POST", credentials: "omit", referrerPolicy: "no-referrer",
        cache: "no-store", keepalive: true, signal: controller ? controller.signal : undefined,
        headers: { apikey: config.key, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(batch)
      });
      if (visitor !== owner) return;
      if (!response.ok) {
        // A lost acknowledgement can leave an already-inserted event in the batch.
        // Isolate validation failures and duplicates without requesting read access.
        if (![400, 409, 422].includes(response.status)) throw new Error("retry");
        if (batch.length > 1) { singles = batch.length; retry = 0; return; }
      }
      for (const row of batch) write(prefix + row.event_id, null);
      queue = queue.filter(row => !batch.includes(row));
      if (singles) singles--;
      retry = 0;
    } catch (_) {
      retry = Math.min(60000, retry ? retry * 2 : 2000);
    } finally {
      clearTimeout(timer);
      inFlight = false;
      controller = null;
      schedule(retry || 120);
    }
  }
  function emit(kind, time, extra) {
    const row = Object.assign({}, empty, {
      event_id: uid(), visitor_id: visitor, occurred_at: new Date(time).toISOString(), kind
    }, extra);
    if (kind !== "open" && kind !== "select") {
      row.run_id = run.id;
      row.mode = run.mode;
      row.play_mode = run.play;
    }
    if (!valid(row)) return;
    queue.push(row);
    write(prefix + row.event_id, JSON.stringify(row));
    trimQueue();
    schedule(650);
  }
  window.addEventListener("online", flush);

  // Checkpoint just the local run token, never the game, profile or room object.
  let run = null, since = null, clock = 0, hidden = false, paused = false;
  const checkpointKey = mode => "shiliu.stats.run." + (mode === "duo" ? "duo" : "solo");
  function checkpoint() {
    try { sessionStorage.setItem(checkpointKey(run.mode), JSON.stringify(run)); } catch (_) {}
  }
  function resume(at) {
    if (run && !hidden && !paused && since === null) {
      since = at;
      clock = setTimeout(() => receive(Date.now(), "pulse"), Math.max(1, beat - Math.max(0, Date.now() - at)));
    }
  }
  function elapsed(at) {
    clearTimeout(clock);
    const delta = since === null ? 0 : Math.min(oneDay - run.ms, Math.max(0, at - since));
    since = null;
    run.ms += delta;
    return delta;
  }
  function suspend(at) {
    if (!run) return;
    const delta = elapsed(at);
    if (delta) emit("heartbeat", at, {active_ms: delta});
    checkpoint();
  }
  function start(at, token, mode, play) {
    if (run === token || !modes.includes(mode) || !plays.includes(play)) return;
    suspend(at);
    run = null;
    const fresh = token.visitor !== visitor || !validId(token.id);
    if (fresh) {
      Object.assign(token, {visitor, id: uid(), ms: 0, answers: [], picks: [], done: false});
    } else {
      try {
        const last = JSON.parse(sessionStorage.getItem(checkpointKey(mode)));
        if (last && last.visitor === visitor && last.id === token.id && last.ms >= token.ms) {
          token.ms = last.ms;
          token.done = token.done || last.done;
          token.answers = last.answers;
          token.picks = last.picks;
        }
      } catch (_) {}
      if (token.done) return;
    }
    if (!whole(token.ms, oneDay)) token.ms = 0;
    if (!Array.isArray(token.answers)) token.answers = [];
    if (!Array.isArray(token.picks)) token.picks = [];
    token.mode = mode;
    token.play = play;
    run = token;
    if (fresh) emit("start", at);
    checkpoint();
    resume(at);
  }
  function disable() {
    clearTimeout(alarm);
    clearTimeout(clock);
    if (controller) controller.abort();
    alarm = singles = retry = 0;
    queue = [];
    visitor = run = since = null;
    paused = false;
    write(idKey, null);
    for (const key of pendingKeys()) write(key, null);
    try {
      sessionStorage.removeItem(checkpointKey("solo"));
      sessionStorage.removeItem(checkpointKey("duo"));
    } catch (_) {}
  }
  function receive(at, action, token, a, b, c, d, e) {
    try {
      if (action === "off") return disable();
      if (action === "open") {
        visitor = visitorId();
        hidden = document.hidden;
        recover();
        return emit("open", at);
      }
      if (!visitor) return;
      if (action === "select") return emit("select", at, {mode: token});
      if (action === "start") return start(at, token, a, b);
      if (action === "hide") { hidden = true; suspend(at); flush(); return; }
      if (action === "show") { hidden = false; resume(at); return; }
      if (action === "pause") { paused = true; suspend(at); return; }
      if (action === "resume") { paused = false; resume(at); return; }
      if (action === "stop") { suspend(at); run = null; paused = false; return; }
      if (action === "pulse") { suspend(at); resume(at); return; }
      if (!run || token !== run) return;
      if (action === "pick" && whole(a, 9) && whole(b, 20000)) {
        run.picks[a] = b;
        checkpoint();
      }
      if (action === "answer" && whole(a, 1099) && !run.answers[a]) {
        const ms = run.mode === "duo" ? (d ? 20000 : run.picks[a]) : e;
        emit("answer", at, {qid:b, correct:c, timed_out:d, answer_ms:whole(ms, 30000) ? ms : null});
        run.answers[a] = true;
        checkpoint();
      }
      if (action === "finish") {
        const delta = elapsed(at);
        emit("finish", at, {active_ms:delta, duration_ms:run.ms, outcome:a, correct_count:b, total_count:c});
        run.done = true;
        checkpoint();
        run = null;
        paused = false;
      }
    } catch (_) { /* Statistics never block gameplay. */ }
  }
  window.attachArenaMetrics(receive);
})();
