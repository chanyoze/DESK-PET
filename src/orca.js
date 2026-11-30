/**
 * Orca 연동 — 에이전트 현황 · 봇 "Needs you" 읽기 · 그 세션으로 가기
 * -------------------------------------------------------------
 * Orca(멀티 에이전트 IDE)의 CLI 를 주기적으로 불러 읽는다. 이벤트를 받는 길이 없어서 폴링이다.
 *
 *   orca agent list --json                                   → 에이전트 상태 (working · blocked · waiting · done)
 *   orca bot list --json                                     → 봇 이름 (5분마다)
 *   orca bot item list --bot <이름> --status needs_you --json → 오너 결정을 기다리는 아이템
 *
 * 아끼는 법
 *  - CLI 호출은 한 줄로 세운다 (자식 프로세스를 겹쳐 띄우지 않는다). 하나마다 타임아웃 후 강제 종료
 *  - CLI 한 번 = Orca.exe(노드 모드) 프로세스 하나 · CPU 약 0.5초 · 메모리 150MB 잠깐 (2026-11-30 잼). 5초마다 부르면 한 코어의 10%
 *  - 그래서 Orca 의 DB 파일(agent-session-domain.db · bot-items.sqlite) 바뀐 시각을 2초마다 보고(stat — 거의 공짜), 바뀌었을 때만 부른다
 *    에이전트: 바뀌면 바로(12초에 한 번까지), 안 바뀌어도 일하는 중 30초 · 아니면 60초 · 자리 비움 2분마다 한 번
 *    Needs you: 바뀌면 바로(1분에 한 번까지), 안 바뀌어도 10분마다. 봇 채팅이 끝남 · 대기로 바뀌면 3초 뒤 한 번 더
 *    파일을 못 찾으면 정해진 간격 (일하는 중 10초 · 아니면 20초 · 자리 비움 60초, Needs you 60초)
 *  - orca 가 없거나 Orca 가 꺼져 있으면 15초 → 30초 → … 5분까지 늘려 가며 조용히 쉰다. 로그는 바뀔 때 한 줄만
 *  - 실패한 다음 첫 성공은 기준선 — 알림을 내지 않는다 (꺼졌다 켜진 걸 "다 끝났다"로 읽지 않게)
 *
 * electron 을 쓰지 않는다 — 콜백으로 바깥(main.js)에 알린다.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';

/** orca 실행 파일 — PATH 에서 찾고, 없으면 설치 기본 자리 */
function findOrca() {
  const names = IS_WIN ? ['orca.exe', 'orca.cmd'] : ['orca'];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const n of names) {
      const p = path.join(dir, n);
      try { if (fs.statSync(p).isFile()) return p; } catch { /* 없음 */ }
    }
  }
  const guesses = IS_WIN
    ? [path.join(process.env.LOCALAPPDATA || '', 'Programs', 'orca', 'resources', 'bin', 'orca.exe')]
    : ['/Applications/Orca.app/Contents/Resources/bin/orca', '/usr/local/bin/orca', '/opt/homebrew/bin/orca'];
  return guesses.find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

/** Orca 의 데이터 폴더 (Electron userData) — 상태 DB 파일의 바뀐 시각만 본다 (읽지는 않는다) */
function defaultDataDir() {
  if (process.env.ORCA_USER_DATA_PATH) return process.env.ORCA_USER_DATA_PATH;
  if (IS_WIN) return path.join(process.env.APPDATA || '', 'orca');
  return path.join(require('os').homedir(), 'Library', 'Application Support', 'orca');
}

/** 자식에게 넘길 환경 — DeskPet 이 Orca 터미널에서 켜졌어도 에이전트로 오해받지 않게 ORCA_* 는 뺀다 */
function cleanEnv() {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^ORCA_/i.test(k) && k !== 'CLAUDE_CODE_ENTRYPOINT') env[k] = v;
  return env;
}

/** worktreeId "repoId::C:/path" → 경로 (폴더 워크스페이스 "folder:id" 는 없음) */
function worktreePath(wt) {
  const s = String(wt || '');
  const i = s.indexOf('::');
  return i > 0 ? s.slice(i + 2) : '';
}
const normPath = (p) => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/**
 * @param {object} o
 * @param {(line:string)=>void} o.log
 * @param {()=>boolean} o.enabled           설정 "Orca 소식 받기"
 * @param {()=>number} o.idleSec            사용자가 자리를 비운 초 (powerMonitor)
 * @param {(changes:Array, agents:Array)=>void} o.onAgents   상태가 바뀐 것들 (기준선이면 changes 는 빈 배열)
 * @param {(fresh:Array, items:Array)=>void} o.onNeeds      새로 Needs you 가 된 것 · 지금 목록 전체
 * @param {Function} [o.exec]              시험용 — child_process.execFile 대신 (tools/test)
 * @param {object} [o.timing]              시험용 — { tick, minGap, itemGap, scale } (scale 은 긴 간격 · 백오프에 곱한다)
 */
function create(o) {
  o.dataDir = o.dataDir || defaultDataDir();
  const exec = o.exec || execFile;
  const T = { tick: 2000, minGap: 12e3, itemGap: 60e3, scale: 1, start: 1500, ...(o.timing || {}) };
  const sc = (ms) => ms * T.scale;
  let bin = null;
  let queue = Promise.resolve();
  let stopped = true;

  // 에이전트 현황
  let agents = [];                  // 마지막으로 읽은 목록
  const track = new Map();          // id → { state, since, workStart }
  let baseline = true;              // 다음 성공은 기준선
  let lastOkAt = 0;
  let fails = 0;
  let available = null;             // 로그를 바뀔 때만 남기려고
  let agentTimer = null;

  // Needs you
  let bots = [];                    // [{ name, ... }]
  let botsAt = 0;
  let needs = [];                   // 지금 Needs you 아이템
  let needsKeys = null;             // 본 것 (uid + 질문 이벤트) — null 이면 기준선
  let needsRunning = false;

  /** CLI 한 번 — 한 줄로 세워서 돈다. 결과는 JSON 의 result, 실패면 null */
  function run(args, timeout = 10000) {
    const job = queue.then(() => new Promise((resolve) => {
      if (!bin) bin = o.bin || findOrca();
      if (!bin) return resolve({ err: 'orca 없음' });
      exec(bin, [...args, '--json'], { timeout, windowsHide: true, env: cleanEnv(), maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        let j = null;
        try { j = JSON.parse(String(stdout || '')); } catch { /* 아래에서 */ }
        if (j && j.ok) return resolve({ result: j.result });
        if (err && err.code === 'ENOENT') bin = null;                       // 지워졌거나 옮겨졌다 — 다음에 다시 찾는다
        resolve({ err: (j && j.error && (j.error.code + ' ' + j.error.message)) || (err && (err.killed ? '시간 초과' : err.message)) || '알 수 없음' });
      });
    }));
    queue = job.then(() => {}, () => {});
    return job;
  }

  function setAvailable(v, why) {
    if (available === v) return;
    available = v;
    o.log(v ? '[orca] 연결됨 — 에이전트 현황을 읽는다' : '[orca] 쉼 — ' + (why || '') + ' (늘려 가며 다시 본다)');
  }

  // ── 언제 읽을지 ───────────────────────────────────────────
  // CLI 한 번이 Orca.exe(노드 모드)를 띄워 CPU 약 0.5초 · 메모리 150MB 를 잠깐 쓴다. 그래서 Orca 가 상태를 적는
  // DB 파일(agent-session-domain.db · bot-items.sqlite, WAL)의 바뀐 시각을 2초마다 보고, 바뀌었을 때만 읽는다.
  // 파일을 못 찾으면(다른 설치 자리 · 다른 버전) 정해진 간격으로 읽는다.
  const AGENT_FILES = ['agent-session-domain.db', 'agent-session-domain.db-wal'];
  const ITEM_FILES = ['bot-items.sqlite', 'bot-items.sqlite-wal'];
  const MIN_GAP = T.minGap;            // 파일이 계속 바뀌어도 에이전트는 12초에 한 번까지
  const ITEM_GAP = T.itemGap;             // 봇 아이템은 봇 수만큼 부르므로 1분에 한 번까지 (봇 채팅이 멈춘 직후는 예외)
  let agentStamp = null;
  let lastAgentPoll = 0;
  let agentRunning = false;
  let backoffUntil = 0;
  let itemStamp = null;
  let lastNeedsPoll = 0;
  let needsForceAt = 0;

  function stamp(files) {
    let s = '';
    let any = false;
    for (const f of files) {
      try { s += fs.statSync(path.join(o.dataDir, f)).mtimeMs + '|'; any = true; } catch { s += '-|'; }
    }
    return any ? s : null;
  }

  /** 파일이 안 바뀌어도 이만큼 지나면 한 번 읽는다 (gated = 파일을 보고 있음) */
  function maxGap(gated) {
    const idle = (o.idleSec() || 0) > 300;
    const working = agents.some((a) => a.state === 'working');
    if (gated) return sc(idle ? 120e3 : working ? 30e3 : 60e3);
    return sc(idle ? 60e3 : working ? 10e3 : 20e3);
  }

  function tick() {
    if (stopped) return;
    const now = Date.now();
    if (!agentRunning && now >= backoffUntil) {
      const s = stamp(AGENT_FILES);
      const gap = now - lastAgentPoll;
      if (fails || gap >= maxGap(s !== null) || (s !== null && s !== agentStamp && gap >= MIN_GAP)) pollAgents();
    }
    if (!needsRunning && available && !fails) {
      const s = stamp(ITEM_FILES);
      const gap = now - lastNeedsPoll;
      const safety = sc(s !== null ? 10 * 60e3 : (o.idleSec() || 0) > 300 ? 180e3 : 60e3);
      if ((needsForceAt && now >= needsForceAt) || gap >= safety || (s !== null && s !== itemStamp && gap >= ITEM_GAP)) pollNeeds();
    }
    agentTimer = setTimeout(tick, T.tick);
  }

  // ── 에이전트 ─────────────────────────────────────────────
  async function pollAgents() {
    if (stopped || agentRunning) return;
    agentRunning = true;
    agentStamp = stamp(AGENT_FILES);           // 읽기 전에 — 읽는 동안 바뀐 것은 다음 차례에 잡힌다
    lastAgentPoll = Date.now();
    try { await pollAgentsOnce(); } finally { agentRunning = false; }
  }

  async function pollAgentsOnce() {
    const r = await run(['agent', 'list'], 10000);
    if (stopped) return;
    if (!r.result || !Array.isArray(r.result.agents)) {
      fails++;
      backoffUntil = Date.now() + sc(Math.min(300e3, 15e3 * 2 ** Math.min(fails - 1, 5)));   // 15초 → 30초 → … 5분
      baseline = true;                         // 다시 붙으면 처음부터 — 그 사이 일은 알리지 않는다
      setAvailable(false, r.err);
      // Orca 가 꺼졌으면 옛 목록을 비운다 — 메뉴에 남거나 캐릭터가 계속 앉아 기다리지 않게
      if (agents.length) {
        agents = [];
        track.clear();
        try { o.onAgents([], [], 'lost'); } catch (e) { o.log('[orca] 처리 오류: ' + e.message); }
      }
      return;
    }
    fails = 0;
    backoffUntil = 0;
    lastOkAt = Date.now();
    setAvailable(true);
    const now = Date.now();
    const list = r.result.agents.filter((a) => a && a.orcaSessionId && (!a.hostId || a.hostId === 'local'));
    const changes = [];
    const seen = new Set();
    for (const a of list) {
      const id = a.orcaSessionId;
      seen.add(id);
      const t = track.get(id);
      if (!t) {
        track.set(id, { state: a.state, since: now, workStart: a.state === 'working' && !baseline ? now : 0 });
        if (!baseline && a.state !== 'done') changes.push({ agent: a, from: null, to: a.state, sec: null });
        continue;
      }
      if (t.state === a.state) continue;
      const sec = t.workStart ? Math.round((now - t.workStart) / 1000) : null;
      if (a.state === 'working' && !t.workStart) t.workStart = now;
      else if (a.state === 'done') t.workStart = 0;
      // blocked · waiting 동안엔 일 시작 시각을 지킨다 — 허락하고 이어서 일하면 한 턴이다
      changes.push({ agent: a, from: t.state, to: a.state, sec: a.state === 'working' ? null : sec });
      t.state = a.state;
      t.since = now;
    }
    for (const [id, t] of track) {
      if (seen.has(id)) continue;
      track.delete(id);
      if (!baseline) changes.push({ agent: { orcaSessionId: id }, from: t.state, to: 'gone', sec: null });
    }
    agents = list;
    const wasBaseline = baseline;
    baseline = false;
    try { o.onAgents(wasBaseline ? [] : changes, list, wasBaseline); } catch (e) { o.log('[orca] 처리 오류: ' + e.message); }
    // 봇 채팅이 멈췄으면 Needs you 를 곧 다시 본다 (봇은 질문을 아이템에 걸고 채팅을 끝낸다)
    if (changes.some((c) => c.agent.kind === 'chat' && String(c.agent.worktreeId || '').startsWith('folder:') && (c.to === 'done' || c.to === 'waiting'))) {
      needsForceAt = Date.now() + sc(3000);
    }
  }

  // ── Needs you ────────────────────────────────────────────
  async function pollNeeds() {
    if (stopped || needsRunning) return;
    needsRunning = true;
    itemStamp = stamp(ITEM_FILES);
    lastNeedsPoll = Date.now();
    needsForceAt = 0;
    try {
      if (!bots.length || Date.now() - botsAt > 5 * 60e3) {
        const b = await run(['bot', 'list'], 10000);
        if (b.result && Array.isArray(b.result.bots)) { bots = b.result.bots.filter((x) => x && x.name && !x.paused); botsAt = Date.now(); }
      }
      const items = [];
      let ok = true;
      for (const bot of bots) {
        if (stopped) return;
        const r = await run(['bot', 'item', 'list', '--bot', bot.name, '--status', 'needs_you'], 15000);
        if (!r.result) { ok = false; continue; }
        for (const it of r.result.items || []) {
          if (it.status !== 'needs_you') continue;
          const q = it.question || {};
          const d = Array.isArray(q.decisions) && q.decisions[0];
          items.push({
            uid: it.uid, number: it.number, bot: bot.name, title: it.title || '',
            question: String((d && d.question) || q.gist || q.text || '').replace(/\s+/g, ' ').trim(),
            qid: q.eventId || '', chatId: (it.chat && it.chat.id) || '',
            at: it.lastActivityAt || it.updatedAt || Date.now(),
          });
        }
      }
      if (stopped) return;
      items.sort((a, b) => b.at - a.at);
      const keyOf = (x) => x.uid + '|' + x.qid;
      const fresh = needsKeys ? items.filter((x) => !needsKeys.has(keyOf(x))) : [];
      // 한 봇이라도 못 읽었으면 본 것 목록을 줄이지 않는다 (다음에 같은 걸 새로 본 걸로 알리지 않게)
      const keys = new Set(items.map(keyOf));
      if (!ok && needsKeys) for (const k of needsKeys) keys.add(k);
      needsKeys = keys;
      needs = items;
      try { o.onNeeds(fresh, items); } catch (e) { o.log('[orca] Needs you 처리 오류: ' + e.message); }
    } finally {
      needsRunning = false;
    }
  }

  // ── 그 세션으로 ──────────────────────────────────────────
  /**
   * 터미널 에이전트 → orca terminal switch (paneKey "tabId:leafId" 로 핸들을 찾는다)
   * 저장소 워크트리의 채팅 → orca worktree activate (그 워크스페이스가 열린다 — 채팅 탭을 고르는 CLI 는 없다)
   * 폴더 워크스페이스(봇 홈) 채팅 → CLI 로는 못 연다 (Orca 도움말: "Folder workspaces cannot be activated from the CLI yet")
   * 결과 { how: 'terminal' | 'worktree' | 'window', err? } — Orca 창을 앞으로 가져오는 건 main.js 가 한다
   */
  async function focus(id) {
    const a = agents.find((x) => x.orcaSessionId === id);
    if (!a) return { how: 'window', err: 'gone' };
    if (a.kind === 'terminal' && a.paneKey) {
      const [tabId, leafId] = String(a.paneKey).split(':');
      const t = await run(['terminal', 'list', '--worktree', 'id:' + a.worktreeId], 10000);
      const term = t.result && (t.result.terminals || []).find((x) => x.tabId === tabId && (!leafId || x.leafId === leafId));
      if (term) {
        const s = await run(['terminal', 'switch', '--terminal', term.handle], 10000);
        if (s.result) return { how: 'terminal' };
        o.log('[orca] terminal switch 실패: ' + s.err);
      }
    }
    if (a.worktreeId && !String(a.worktreeId).startsWith('folder:')) {
      const w = await run(['worktree', 'activate', '--worktree', 'id:' + a.worktreeId], 15000);
      if (w.result) return { how: 'worktree' };
      o.log('[orca] worktree activate 실패: ' + w.err);
    }
    return { how: 'window' };
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    baseline = true;
    // 시험용 — 이미 Needs you 인 것도 새로 본 걸로 알린다 (평소엔 켤 때 있던 것은 카드에만 넣고 조용히)
    needsKeys = process.env.DESKPET_ORCA_ALERT_EXISTING ? new Set() : null;
    lastAgentPoll = 0;
    lastNeedsPoll = 0;
    backoffUntil = 0;
    clearTimeout(agentTimer);
    agentTimer = setTimeout(tick, T.start);
  }

  function stop() {
    stopped = true;
    clearTimeout(agentTimer);
    agents = [];
    track.clear();
    needs = [];
    needsKeys = null;
    available = null;
    fails = 0;
    lastOkAt = 0;
  }

  /** 지금 Orca 를 믿고 훅 쪽 알림을 생략해도 되는지 — 실패 없이, 다음 폴링 간격의 두 배 + 10초 안에 읽었을 때만 */
  const healthy = () => !stopped && !fails && lastOkAt > 0 && Date.now() - lastOkAt < Math.max(sc(30e3), maxGap(agentStamp !== null) * 2 + sc(10e3));

  /** 훅 이벤트가 Orca 가 보고 있는 세션인지 — Orca 세션 id, 아니면 cwd 가 Orca 워크트리 경로와 같은지 */
  function owns(via, cwd) {
    if (!healthy()) return null;
    const sid = via && via.orcaSession;
    if (sid) {
      const a = agents.find((x) => x.orcaSessionId === sid);
      if (a) return a;
    }
    // 터미널 에이전트는 ORCA_AGENT_SESSION_ID 가 없고 ORCA_PANE_KEY("tabId:leafId") 가 있다 — agent list 의 paneKey 와 같은 모양
    const pane = via && via.orcaPane;
    if (pane) {
      const a = agents.find((x) => x.paneKey === pane);
      if (a) return a;
    }
    const c = normPath(cwd);
    if (c && (via && (via.orcaSession || via.orcaTerminal || via.orcaPane || via.entry === 'orca'))) {
      const a = agents.find((x) => normPath(worktreePath(x.worktreeId)) === c);
      if (a) return a;
    }
    return null;
  }

  return {
    start, stop, focus, owns, healthy,
    get agents() { return agents; },
    get needs() { return needs; },
    get bots() { return bots; },
    since: (id) => (track.get(id) || {}).since || 0,
    workStart: (id) => (track.get(id) || {}).workStart || 0,
    get running() { return !stopped; },
  };
}

module.exports = { create, findOrca, worktreePath };
