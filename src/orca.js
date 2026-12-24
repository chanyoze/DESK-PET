/**
 * Orca 연동 — 에이전트 현황 · 봇 아이템 읽기 · 그 세션으로 가기
 * -------------------------------------------------------------
 * Orca(멀티 에이전트 IDE)의 CLI 를 주기적으로 불러 읽는다. 이벤트를 받는 길이 없어서 폴링이다.
 *
 *   orca agent list --json                                   → 에이전트 상태 (working · blocked · waiting · done)
 *   orca bot list --json                                     → 봇 이름 (5분마다)
 *   orca bot item list --bot <이름> --limit 100 --json     → 그 봇의 열린 아이템 (Needs you · 진행 중 · 기다림 · 계획 — 봇당 한 번)
 *
 * 폴링 규칙 — 간격 숫자는 여기 한 곳에만 둔다 (문서는 이곳을 가리킨다)
 *  - CLI 한 번 = orca.exe 가 Orca.exe(노드 모드)를 띄운다 · 0.4~2.5초 · CPU 약 0.5초 · 150MB 잠깐. 그래서 한 줄로 세우고(겹쳐 띄우지 않는다)
 *    타임아웃이면 프로세스 트리째 끝낸다. 그 세션으로(focus)는 사용자가 누른 것이라 줄을 건너뛴다
 *  - Orca 가 상태를 적는 DB 파일의 바뀐 시각을 2초마다 보고(stat — 거의 공짜) 바뀌었을 때만 부른다.
 *    채팅 상태 agent-session-domain.db · 터미널 에이전트 상태 agent-hooks/last-status.db · 봇 아이템 bot-items.sqlite (2026-12-01 잼)
 *    에이전트: 바뀌면 바로(12초에 한 번까지), 안 바뀌어도 일하는 중 3분 · 아니면 5분 · 자리 비움 10분마다 한 번
 *    봇 아이템: 바뀌면 바로(3분에 한 번까지), 안 바뀌어도 10분마다. 봇 홈 채팅이 끝남 · 대기로 바뀌면 3초 뒤 그 봇만
 *    (봇은 질문을 아이템에 걸고 곧 채팅을 끝낸다 — 새 Needs you 는 대개 이 길로 잡힌다. 질문 뒤 채팅이 더 이어지면 그만큼 늦다, 길어도 3분)
 *    파일을 못 찾으면(다른 설치 자리 · 다른 버전) 정해진 간격 — 에이전트 일하는 중 10초 · 아니면 20초 · 자리 비움 60초, 봇 아이템 60초 · 자리 비움 3분
 *  - orca 가 없거나 Orca 가 꺼져 있으면 15초 → 30초 → … 5분까지 늘려 가며 조용히 쉰다. 로그는 바뀔 때 한 줄만
 *  - 실패한 다음 첫 성공은 기준선 — 알림을 내지 않는다 (꺼졌다 켜진 걸 "다 끝났다"로 읽지 않게)
 *
 * electron 을 쓰지 않는다 — 콜백으로 바깥(main.js)에 알린다.
 */
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const IS_WIN = process.platform === 'win32';

/** orca 실행 파일 — PATH 에서 찾고, 없으면 설치 기본 자리 (윈도우는 orca.exe 만 — orca.cmd 는 shell 없이 못 띄우고 늘 옆에 orca.exe 가 있다) */
function findOrca() {
  const name = IS_WIN ? 'orca.exe' : 'orca';
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, name);
    try { if (fs.statSync(p).isFile()) return p; } catch { /* 없음 */ }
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
 * @param {()=>number} o.idleSec            사용자가 자리를 비운 초 (powerMonitor)
 * @param {(changes:Array, agents:Array, baseline:boolean)=>void} o.onAgents   상태가 바뀐 것들 (기준선이면 changes 는 빈 배열)
 * @param {()=>void} o.onLost               Orca 가 꺼져 목록을 비웠다
 * @param {(fresh:Array, items:Array)=>void} o.onItems      새로 Needs you 가 된 것 · 지금 열린 아이템 전체
 * @param {Function} [o.exec]              시험용 — child_process.execFile 대신 (test/)
 * @param {object} [o.timing]              시험용 — { tick, start, minGap, itemGap, scale } (scale 은 긴 간격 · 백오프에 곱한다)
 */
function create(o) {
  o.dataDir = o.dataDir || defaultDataDir();
  const exec = o.exec || execFile;
  const T = { tick: 2000, start: 1500, minGap: 12e3, itemGap: 180e3, scale: 1, ...(o.timing || {}) };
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

  // 봇 아이템
  let bots = [];                    // [{ name, ... }]
  let botsAt = 0;
  let items = [];                   // 지금 열린 아이템 (끝남 · 취소는 CLI 가 빼고 준다)
  let needsKeys = null;             // 본 Needs you (uid + 질문 이벤트) — null 이면 기준선
  let needsRunning = false;

  /** CLI 한 번 — 한 줄로 세워서 돈다 (now 면 줄을 건너뛴다). 결과는 JSON 의 result, 실패면 err */
  function run(args, timeout, now) {
    const call = () => new Promise((resolve) => {
      if (!bin) bin = o.bin || findOrca();
      if (!bin) return resolve({ err: 'orca 없음' });
      // 윈도우는 orca.exe 만 죽이면 그것이 띄운 Orca.exe 가 남는다 (2026-12-01 잼) — 트리째. 줄은 죽기를 기다리지 않는다
      const timer = setTimeout(() => {
        if (IS_WIN && child.pid) execFile('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true }, () => {});
        else child.kill();
        resolve({ err: '시간 초과' });
      }, timeout);
      const child = exec(bin, [...args, '--json'], { windowsHide: true, env: cleanEnv(), maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
        clearTimeout(timer);
        let j = null;
        try { j = JSON.parse(String(stdout || '')); } catch { /* 아래에서 */ }
        if (j && j.ok) return resolve({ result: j.result });
        if (err && err.code === 'ENOENT') bin = null;                       // 지워졌거나 옮겨졌다 — 다음에 다시 찾는다
        resolve({ err: (j && j.error && (j.error.code + ' ' + j.error.message)) || (err && err.message) || '알 수 없음' });
      });
    });
    if (now) return call();
    const job = queue.then(call);
    queue = job.then(() => {}, () => {});
    return job;
  }

  function setAvailable(v, why) {
    if (available === v) return;
    available = v;
    o.log(v ? '[orca] 연결됨 — 에이전트 현황을 읽는다' : '[orca] 쉼 — ' + (why || '') + ' (늘려 가며 다시 본다)');
  }

  // ── 언제 읽을지 (규칙은 머리 주석) ─────────────────────────
  const AGENT_FILES = ['agent-session-domain.db', 'agent-session-domain.db-wal', 'agent-hooks/last-status.db', 'agent-hooks/last-status.db-wal'];
  const ITEM_FILES = ['bot-items.sqlite', 'bot-items.sqlite-wal'];
  let agentStamp = null;
  let lastAgentPoll = 0;
  let agentRunning = false;
  let backoffUntil = 0;
  let itemStamp = null;
  let lastNeedsPoll = 0;
  let needsForceAt = 0;
  const forceBots = new Set();      // 채팅이 멈춘 봇 — 그 봇만 다시 읽는다 ('*' 이면 전부)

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
    if (gated) return sc(idle ? 600e3 : working ? 180e3 : 300e3);
    return sc(idle ? 60e3 : working ? 10e3 : 20e3);
  }

  function tick() {
    if (stopped) return;
    const now = Date.now();
    if (!agentRunning && now >= backoffUntil) {
      const s = stamp(AGENT_FILES);
      const gap = now - lastAgentPoll;
      if (fails || gap >= maxGap(s !== null) || (s !== null && s !== agentStamp && gap >= T.minGap)) pollAgents();
    }
    if (!needsRunning && available && !fails) {
      const s = stamp(ITEM_FILES);
      const gap = now - lastNeedsPoll;
      const safety = sc(s !== null ? 10 * 60e3 : (o.idleSec() || 0) > 300 ? 180e3 : 60e3);
      if (gap >= safety || (s !== null && s !== itemStamp && gap >= T.itemGap)) pollNeeds(null);
      else if (needsForceAt && now >= needsForceAt) pollNeeds(forceBots.has('*') ? null : new Set(forceBots));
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
        try { o.onLost(); } catch (e) { o.log('[orca] 처리 오류: ' + e.message); }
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
    // 봇 홈 채팅(폴더 워크스페이스 · 이름 = 봇 이름)이 멈췄으면 그 봇의 Needs you 를 곧 다시 본다
    for (const { agent: a, to } of changes) {
      if (a.kind !== 'chat' || !String(a.worktreeId || '').startsWith('folder:') || (to !== 'done' && to !== 'waiting')) continue;
      forceBots.add(bots.some((b) => b.name === a.workspace) ? a.workspace : '*');
      needsForceAt = Date.now() + sc(3000);
    }
  }

  // ── 봇 아이템 ────────────────────────────────────────────
  /** only — 이 봇들만 다시 읽는다 (나머지 봇의 아이템은 그대로). null 이면 전부 */
  async function pollNeeds(only) {
    if (stopped || needsRunning) return;
    needsRunning = true;
    if (!only) {                               // 일부만 읽은 회차는 파일 게이트를 앞당기지 않는다
      itemStamp = stamp(ITEM_FILES);
      lastNeedsPoll = Date.now();
    }
    needsForceAt = 0;
    forceBots.clear();
    try {
      if (Date.now() - botsAt > 5 * 60e3) {
        const b = await run(['bot', 'list'], 10000);
        if (b.result && Array.isArray(b.result.bots)) { bots = b.result.bots.filter((x) => x && x.name && !x.paused); botsAt = Date.now(); }
      }
      const next = only ? items.filter((x) => !only.has(x.bot)) : [];
      let ok = true;
      for (const bot of only ? bots.filter((b) => only.has(b.name)) : bots) {
        if (stopped) return;
        const r = await run(['bot', 'item', 'list', '--bot', bot.name, '--limit', '100'], 15000);
        // 못 읽은 봇은 지난 목록을 그대로 둔다 — 비우면 카드에서 아이템이 끝난 것처럼 사라진다
        if (!r.result) { ok = false; next.push(...items.filter((x) => x.bot === bot.name)); continue; }
        for (const it of r.result.items || []) {
          const q = it.question || {};
          const d = Array.isArray(q.decisions) && q.decisions[0];
          next.push({
            uid: it.uid, number: it.number, bot: bot.name, title: it.title || '', status: it.status || '',
            question: String((d && d.question) || q.gist || q.text || '').replace(/\s+/g, ' ').trim(),
            wait: String((it.wait && it.wait.text) || '').replace(/\s+/g, ' ').trim(),
            qid: q.eventId || '', chatId: (it.chat && it.chat.id) || '',
            at: it.lastActivityAt || it.updatedAt || Date.now(),
          });
        }
      }
      if (stopped) return;
      next.sort((a, b) => b.at - a.at);
      const keyOf = (x) => x.uid + '|' + x.qid;
      const needs = next.filter((x) => x.status === 'needs_you');
      const fresh = needsKeys ? needs.filter((x) => !needsKeys.has(keyOf(x))) : [];
      // 한 봇이라도 못 읽었으면 본 것 목록을 줄이지 않는다 (다음에 같은 걸 새로 본 걸로 알리지 않게)
      const keys = new Set(needs.map(keyOf));
      if (!ok && needsKeys) for (const k of needsKeys) keys.add(k);
      needsKeys = keys;
      items = next;
      try { o.onItems(fresh, next); } catch (e) { o.log('[orca] 봇 아이템 처리 오류: ' + e.message); }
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
      const t = await run(['terminal', 'list', '--worktree', 'id:' + a.worktreeId], 10000, true);
      const term = t.result && (t.result.terminals || []).find((x) => x.tabId === tabId && (!leafId || x.leafId === leafId));
      if (term) {
        const s = await run(['terminal', 'switch', '--terminal', term.handle], 10000, true);
        if (s.result) return { how: 'terminal' };
        o.log('[orca] terminal switch 실패: ' + s.err);
      }
    }
    if (a.worktreeId && !String(a.worktreeId).startsWith('folder:')) {
      const w = await run(['worktree', 'activate', '--worktree', 'id:' + a.worktreeId], 15000, true);
      if (w.result) return { how: 'worktree' };
      o.log('[orca] worktree activate 실패: ' + w.err);
    }
    return { how: 'window' };
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    baseline = true;
    needsKeys = null;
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
    items = [];
    needsKeys = null;
    available = null;
    fails = 0;
    lastOkAt = 0;
  }

  /** 지금 Orca 를 믿고 훅 쪽 알림을 생략해도 되는지 — 실패 없이, 다음 폴링 간격의 두 배 + 10초 안에 읽었을 때만 */
  const healthy = () => !stopped && !fails && lastOkAt > 0 && Date.now() - lastOkAt < Math.max(sc(30e3), maxGap(agentStamp !== null) * 2 + sc(10e3));

  /** 훅 이벤트가 Orca 가 보고 있는 세션인지 — Orca 세션 id · paneKey, 아니면 cwd 와 경로가 같은 Orca 워크트리가 하나뿐일 때 */
  function owns(via, cwd) {
    if (!healthy() || !via) return null;
    if (via.orcaSession) {
      const a = agents.find((x) => x.orcaSessionId === via.orcaSession);
      if (a) return a;
    }
    // 터미널 에이전트는 ORCA_AGENT_SESSION_ID 가 없고 ORCA_PANE_KEY("tabId:leafId") 가 있다 — agent list 의 paneKey 와 같은 모양
    if (via.orcaPane) {
      const a = agents.find((x) => x.paneKey === via.orcaPane);
      if (a) return a;
    }
    const c = normPath(cwd);
    if (c && (via.orcaSession || via.orcaTerminal || via.orcaPane || via.entry === 'orca')) {
      const same = agents.filter((x) => normPath(worktreePath(x.worktreeId)) === c);
      if (same.length === 1) return same[0];   // 한 워크트리에 채팅이 여럿이면 어느 것인지 모른다 — 훅 그대로
    }
    return null;
  }

  return {
    start, stop, focus, owns, healthy,
    get agents() { return agents; },
    get items() { return items; },
    get bots() { return bots; },
    since: (id) => (track.get(id) || {}).since || 0,
    workStart: (id) => (track.get(id) || {}).workStart || 0,
    get running() { return !stopped; },
  };
}

module.exports = { create, findOrca };
