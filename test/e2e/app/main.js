/**
 * e2e 하네스 — 저장소의 src/main.js 를 그대로 띄우되
 *  - orca CLI 는 가짜 (시간표대로 상태를 돌려준다, terminal switch 같은 화면 바꾸는 호출도 가짜)
 *  - Orca 창 앞으로(powershell -Proc Orca)도 가짜 — 오너의 Orca 화면을 건드리지 않는다
 *  - userData · 홈(~/.claude · ~/.gemini) · 포트는 test/e2e.test.js 가 임시로 만들어 넘긴다
 * 결과는 OUT/results.json, 앱 로그는 userData/deskpet.log.
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const cp = require('child_process');

const OUT = process.env.E2E_OUT;
const PORT = Number(process.env.E2E_PORT);
const results = { fake: [], samples: {}, focus: {}, errors: [] };
const note = (k, v) => { results.samples[k] = v; };

// ── 가짜 orca ─────────────────────────────────────────────
let t0 = 0;
let ready = false;      // 캐릭터가 뜬 뒤에야 시간표를 시작한다 (느린 CI 에서 렌더러보다 먼저 상태가 바뀌지 않게)
const sec = () => (t0 ? (Date.now() - t0) / 1000 : 0);
const ag = (id, kind, state, folder) => ({
  orcaSessionId: id, kind, agent: 'claude', state, hostId: 'local',
  worktreeId: folder ? 'folder:f-' + id : 'repo1::C:/e2e/' + id, workspace: folder ? 'DeskBot' : 'ws-' + id,
  title: folder ? 'DeskBot' : 't-' + id, paneKey: 'tab-' + id + ':leaf-' + id, updatedAt: Date.now(),
});
function agentsNow(s) {
  if (s >= 5 && s < 6) return null;                                         // Orca 꺼짐
  return [
    ag('a1', 'terminal', s < 1.5 ? 'working' : 'done'),                     // 기준선부터 일하던 것 → 끝남(걸린 시간 모름 → 소리 냄)
    ag('a2', 'chat', s < 0.5 ? 'done' : s < 1.0 ? 'working' : 'done'),      // 짧은 턴 → 조용히
    ag('a3', 'terminal', s < 0.5 ? 'done' : s < 1.0 ? 'working' : 'blocked'), // 허락 필요
    ag('a4', 'chat', s < 0.5 ? 'done' : s < 2.0 ? 'working' : 'waiting'),   // 입력 대기
    ag('home', 'chat', 'done', true),                                       // 봇 홈
  ];
}
const it = (uid, number, title, status, extra = {}) => ({ uid, number, title, status, chat: { id: 'home' }, question: null, lastActivityAt: Date.now(), ...extra });
function itemsNow(s) {
  const open = [it('u2', 8, 'E2E 진행', 'in_progress'), it('u4', 10, 'E2E 기다림', 'waiting', { wait: { text: '상시 운영' } })];
  if (s < 2.0) return [...open, it('u3', 9, 'E2E 계획', 'planned')];    // 계획 — t 2 에 끝나서 빠진다
  return [it('u1', 7, 'E2E 결정', 'needs_you', { question: { eventId: 'e1', decisions: [{ question: '이대로 할까요?' }] } }), ...open];
}
const realExecFile = cp.execFile;
cp.execFile = function (file, args, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  const a = Array.isArray(args) ? args : [];
  if (/fake-orca/i.test(String(file))) {
    const cmd = a.filter((x) => x !== '--json').join(' ');
    results.fake.push(cmd);
    if (a[0] === 'agent' && !t0 && ready) t0 = Date.now();
    let res = { ok: true, result: {} };
    if (a[0] === 'agent') {
      const l = agentsNow(sec());
      res = l ? { ok: true, result: { agents: l } } : { ok: false, error: { code: 'runtime_unavailable', message: 'e2e off' } };
    } else if (a[0] === 'bot' && a[1] === 'list') res = { ok: true, result: { bots: [{ name: 'DeskBot' }] } };
    else if (a[0] === 'bot' && a[1] === 'item') res = { ok: true, result: { items: itemsNow(sec()) } };
    else if (a[0] === 'terminal' && a[1] === 'list') res = { ok: true, result: { terminals: [{ handle: 'term_a3', tabId: 'tab-a3', leafId: 'leaf-a3' }] } };
    setTimeout(() => cb && cb(res.ok ? null : new Error('exit 1'), JSON.stringify(res), ''), 5);
    return { kill() {} };
  }
  if (/powershell/i.test(String(file)) && a.includes('-Proc')) {          // Orca 창 앞으로 — 가짜
    results.fake.push('powershell -Proc ' + a[a.indexOf('-Proc') + 1]);
    setTimeout(() => cb && cb(null, 'ok', ''), 5);
    return { kill() {} };
  }
  return realExecFile.apply(this, arguments);
};

require(path.join(process.env.E2E_REPO, 'src', 'main.js'));
const { app, BrowserWindow } = require('electron');

const petWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('index.html'));
const setWin = () => BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.webContents.getURL().includes('settings'));
const js = (w, code) => w.webContents.executeJavaScript(code);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { if (await fn()) return true; } catch { /* 아직 */ } await sleep(50); }
  results.errors.push('시간 초과: ' + what);
  return false;
}
function post(p, body, headers = {}) {
  return new Promise((resolve) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port: PORT, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, ...headers } }, (res) => {
      let txt = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { txt += d; });
      res.on('end', () => { try { resolve(JSON.parse(txt)); } catch { resolve(txt); } });
    });
    req.on('error', (e) => { results.errors.push('post ' + p + ': ' + e.message); resolve(); });
    req.end(data);
  });
}
const sessions = () => js(petWin(), 'window.petAPI.claudeSessions()');
const atSec = (s) => until(() => sec() >= s, 30000, 't=' + s);

app.whenReady().then(async () => {
  // 사람이 자리를 비웠는지에 따라 간격이 달라지지 않게 — 늘 '자리에 있음'
  try { require('electron').powerMonitor.getSystemIdleTime = () => 0; } catch (e) { results.errors.push('idle stub: ' + e.message); }
  try {
    await until(async () => petWin() && js(petWin(), '!!(window.__pets && window.__pets[0] && window.__pets[0].view)'), 20000, '캐릭터');
    ready = true;
    await until(() => t0, 10000, '첫 Orca 읽기');
    const cardItems = () => js(petWin(), 'Array.from(document.querySelectorAll(".todo-decision")).map(e => e.innerText)');
    await until(async () => (await cardItems()).some((t) => t.includes('E2E 계획')), 3000, '할 일 카드에 계획 아이템');
    note('todoItemsEarly', await cardItems());
    await atSec(4);
    note('sessions4', await sessions());
    note('items4', await js(petWin(), 'window.petAPI.botItemsGet()'));
    note('todoItems4', await cardItems());
    note('todoGroups4', await js(petWin(), 'Array.from(document.querySelectorAll(".todo-group")).map(e => e.innerText)'));
    results.focus.planned = await js(petWin(), 'window.petAPI.claudeFocus("orcaitem:u2")');

    // 정각 recap — 결정할 것이 있으면 말한다 · 기다리는 것만이면 조용히 (렌더러로 바로 보낸다), "지금 정리해줘" 는 메인이 봇 목록을 붙인다
    const recap = (r) => petWin().webContents.send('pet:recap', { open: [], todayAll: 0, backlogOpen: 0, total: 0, doneToday: 0, now: Date.now(), ...r });
    recap({ reason: 'scheduled', decide: [], waiting: 2 });
    recap({ reason: 'scheduled', decide: [{ bot: 'DeskBot', title: 'E2E 결정' }], waiting: 2 });
    await js(petWin(), 'window.petAPI.recapNow()');

    // 밖에서 할 일 · 메모 넣기 (deskpet.ps1 todo · note 가 쓰는 길)
    results.outside = {
      todo: await post('/todo', { text: 'E2E 할 일', date: 'today' }),
      note: await post('/note', { text: 'E2E 메모' }),
    };
    await post('/say', { text: 'build ok', source: '빌드', level: 'done', mood: 'happy' });    // deskpet.ps1 run 성공 — 말 안 함
    await post('/say', { text: 'build fail', source: '빌드', level: 'fail', mood: 'fail' });   // 실패는 알린다

    // 그 세션으로 (가짜 CLI · 가짜 창 앞으로)
    results.focus.term = await js(petWin(), 'window.petAPI.claudeFocus("orca:a3")');
    results.focus.chat = await js(petWin(), 'window.petAPI.claudeFocus("orca:a4")');
    results.focus.home = await js(petWin(), 'window.petAPI.claudeFocus("orca:home")');
    results.focus.item = await js(petWin(), 'window.petAPI.claudeFocus("orcaitem:u1")');

    // 훅 — Orca 세션(id) · 평범한 터미널 · Orca 터미널(paneKey)의 허락 요청 · Orca 안 Gemini
    await post('/claude', { session_id: 'hook-orca', hook_event_name: 'UserPromptSubmit', cwd: 'C:/e2e/a4' }, { 'X-Orca-Session': 'a4', 'X-Claude-Entry': 'orca' });
    await post('/claude', { session_id: 'hook-plain', hook_event_name: 'UserPromptSubmit', cwd: 'C:/e2e/plain' });
    await post('/claude', { session_id: 'hook-pane', hook_event_name: 'Notification', notification_type: 'permission_prompt', cwd: 'C:/zzz' }, { 'X-Orca-Pane': 'tab-a3:leaf-a3', 'X-Orca-Terminal': 'term_a3' });
    await post('/say', { text: 'gemini in orca', source: 'Gemini', level: 'done', orca: { pane: 'tab-a3:leaf-a3' } });
    await post('/say', { text: 'gemini not listed', source: 'Gemini', level: 'done', orca: { pane: 'tab-x:leaf-x' } });   // agy -p — Orca 목록에 없다
    await post('/say', { text: 'gemini error', source: 'Gemini', level: 'fail', mood: 'alert', orca: { pane: 'tab-a3:leaf-a3' } });   // 오류는 Orca 세션이어도 알린다
    await sleep(300);
    note('hookSessions', (await sessions()).filter((x) => !x.orca).map((x) => x.sid));

    // Orca 꺼짐 (t 5~6)
    await atSec(5.6);
    note('sessionsOff', await sessions());

    // 설정 — Orca 소식 끄기 · 다시 켜기
    await atSec(6.5);
    await js(petWin(), 'window.petAPI.openSettings()');
    await until(() => setWin() && js(setWin(), '!!window.prefsAPI'), 10000, '설정 창');
    note('settingsRows', await js(setWin(), 'document.body.innerText.split(String.fromCharCode(10)).filter(l => /Orca 소식 받기|봇 홈 채팅도|소식 말하기/.test(l))'));
    note('settingsGroups', await js(setWin(), 'Array.from(document.querySelectorAll("h2")).map(e => e.innerText)'));
    note('orcaOff', await js(setWin(), 'window.prefsAPI.set("orcaOn", false).then(s => s.orca)'));
    note('sessionsDisabled', (await sessions()).filter((x) => x.orca).length);
    note('itemsDisabled', (await js(petWin(), 'window.petAPI.botItemsGet()')).length);
    note('orcaOn', await js(setWin(), 'window.prefsAPI.set("orcaOn", true).then(s => s.orca)'));
    await until(async () => (await sessions()).some((x) => x.orca), 10000, '다시 켜면 Orca 목록');
    note('sessionsReenabled', (await sessions()).filter((x) => x.orca).length);
  } catch (e) {
    results.errors.push(String(e && e.stack || e));
  }
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  app.exit(0);
});
