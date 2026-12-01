/**
 * e2e — 격리한 DeskPet 을 실제로 띄워 Orca 연동을 끝까지 본다 (test/e2e/app/main.js 하네스).
 * 실행 중인 오너 앱 · 실제 ~/.claude · ~/.gemini · 오너의 Orca 와 겹치지 않는다:
 *  userData · USERPROFILE · HOME 을 임시 폴더로, 포트는 빈 포트, orca CLI 와 Orca 창 앞으로는 가짜, 윈도우 알림은 끔.
 * 화면에 캐릭터 창이 10초쯤 잠깐 뜬다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const REPO = path.join(__dirname, '..');

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

test('격리 앱 — Orca 알림 · 메뉴 목록 · 결정할 것 · 그 세션으로 · 훅 중복 생략 · 꺼짐 · 설정 끄고 켜기', { timeout: 120000 }, async () => {
  const electron = require('electron');            // devDependency — electron.exe 경로
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-e2e-'));
  const ud = path.join(tmp, 'userData');
  const home = path.join(tmp, 'home');
  const out = path.join(tmp, 'out');
  const orcaData = path.join(tmp, 'no-orca-data');   // 비워 둔다 → 고정 간격(시험 배율)으로 읽는다
  for (const d of [ud, home, out]) fs.mkdirSync(d, { recursive: true });
  const port = await freePort();
  fs.writeFileSync(path.join(ud, 'settings.json'), JSON.stringify({ notifyPort: port, updateCheck: false, toastOn: false }));

  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^ORCA_/i.test(k) || k === 'CLAUDE_CODE_ENTRYPOINT' || k === 'ELECTRON_RUN_AS_NODE') delete env[k];
  Object.assign(env, {
    DESKPET_USERDATA: ud, USERPROFILE: home, HOME: home,
    DESKPET_TEST_ORCA_BIN: 'fake-orca', DESKPET_TEST_ORCA_DATA: orcaData,
    DESKPET_TEST_ORCA_TIMING: JSON.stringify({ tick: 100, minGap: 200, itemGap: 500, scale: 0.02, start: 300 }),
    E2E_REPO: REPO, E2E_OUT: out, E2E_PORT: String(port),
  });

  await new Promise((resolve, reject) => {
    const p = spawn(electron, [path.join(__dirname, 'e2e', 'app')], { env, stdio: 'ignore', windowsHide: false });
    const kill = setTimeout(() => { p.kill(); reject(new Error('앱이 90초 안에 끝나지 않았다')); }, 90000);
    p.on('exit', () => { clearTimeout(kill); resolve(); });
    p.on('error', reject);
  });

  const logFile = path.join(ud, 'deskpet.log');
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
  const resFile = path.join(out, 'results.json');
  assert.ok(fs.existsSync(resFile), '결과 파일이 없다 — 로그:\n' + log.slice(-3000));
  const r = JSON.parse(fs.readFileSync(resFile, 'utf8'));
  const has = (s) => log.includes(s);
  const ctx = '\n--- 로그 끝 ---\n' + log.slice(-2500) + '\n--- 결과 ---\n' + JSON.stringify(r, null, 1).slice(0, 2500);

  try {
    assert.deepEqual(r.errors, [], '하네스 오류' + ctx);

    // A1 — 상태 바뀜이 알림 카드로 (20초 미만 짧은 턴은 조용히)
    assert.ok(has('반응: done ws-a1'), '끝남 카드' + ctx);
    assert.ok(has('반응: permission ws-a3'), '허락 필요 카드' + ctx);
    assert.ok(has('반응: waiting ws-a4'), '입력 대기 카드' + ctx);
    assert.ok(!has('반응: done ws-a2'), '짧은 턴은 조용히' + ctx);

    // A1 — 메뉴 "Claude 세션" 목록
    const s4 = r.samples.sessions4;
    const a3 = s4.find((x) => x.sid === 'orca:a3');
    assert.ok(a3 && a3.state === 'permission' && a3.project === 'ws-a3 · t-a3', '메뉴 목록에 Orca 에이전트' + ctx);
    assert.equal(s4[0].sid, 'orca:a3', '손이 필요한 것 먼저');
    assert.ok(s4.some((x) => x.sid === 'orca:home' && x.project === 'DeskBot'), '봇 홈은 이름 하나로');

    // A3 — Needs you 알림 · 할 일 카드 "결정할 것"
    assert.ok(has('반응: needs DeskBot'), 'Needs you 카드' + ctx);
    assert.deepEqual(r.samples.decisions4.map((d) => d.title), ['E2E 결정']);
    assert.ok(r.samples.todoDecisions4.length === 1 && r.samples.todoDecisions4[0].includes('이대로 할까요?'), '할 일 카드 결정할 것' + ctx);

    // A2 — 그 세션으로 (가짜 CLI 로만)
    assert.equal(r.focus.term.how, 'terminal');
    assert.equal(r.focus.chat.how, 'worktree');
    assert.equal(r.focus.home.how, 'window');
    assert.equal(r.focus.item.how, 'window', '봇 아이템은 그 봇 채팅(봇 홈) → 창만');
    assert.ok(r.fake.includes('terminal switch --terminal term_a3'), r.fake.join(' / '));
    assert.ok(r.fake.includes('worktree activate --worktree id:repo1::C:/e2e/a4'));
    assert.ok(r.fake.includes('powershell -Proc Orca'), 'Orca 창 앞으로 (가짜)');

    // 중복 방지 — Orca 세션 훅은 생략, 평범한 훅은 그대로, Orca 세션의 허락 요청은 Orca 이름으로, Orca 안 Gemini 생략
    assert.ok(has('Orca 세션이라 훅 알림 생략: ws-a4'), ctx);
    assert.deepEqual(r.samples.hookSessions, ['hook-plain'], '평범한 훅 세션만 목록에');
    assert.ok(has('Orca 세션의 permission 은 훅으로 알림: ws-a3'), ctx);
    assert.ok(has('[notify] Orca 세션이라 생략: Gemini gemini in orca'), ctx);
    assert.ok(has('Gemini gemini not listed') && !has('생략: Gemini gemini not listed'), 'Orca 가 모르는 Gemini 는 알린다' + ctx);
    assert.ok(has('say: alert Gemini gemini error'), 'Orca 세션의 Gemini 오류도 알린다' + ctx);

    // Orca 꺼짐 — 목록을 비우고 로그는 쉼 한 줄
    assert.equal(r.samples.sessionsOff.filter((x) => x.orca).length, 0, '꺼지면 Orca 목록 비움' + ctx);
    assert.equal((log.match(/\[orca\] 쉼/g) || []).length, 1, '쉼 로그 한 줄' + ctx);

    // 설정 — 끄면 목록 · 결정할 것이 비고, 켜면 돌아온다
    assert.equal(r.samples.settingsRows.length, 2, '설정 창에 Orca 줄 둘' + ctx);
    assert.equal(r.samples.orcaOff.on, false);
    assert.equal(r.samples.sessionsDisabled, 0);
    assert.equal(r.samples.decisionsDisabled, 0);
    assert.equal(r.samples.orcaOn.on, true);
    assert.ok(r.samples.sessionsReenabled > 0);

    // 실제 orca · 실제 창 앞으로는 한 번도 안 불렀다 (가짜만)
    assert.ok(!has('orca 없음'), '가짜 orca 를 썼다');
  } finally {
    if (!process.env.E2E_KEEP) fs.rmSync(tmp, { recursive: true, force: true });
    else console.log('e2e 임시 폴더:', tmp);
  }
});
