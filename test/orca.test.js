/**
 * src/orca.js 단위 시험 — 가짜 orca CLI(exec 주입)로 상태 바뀜 · Needs you · 그 세션으로 · 중복 판단 · 꺼짐/백오프.
 * 실제 orca 를 부르지 않는다 (오너의 Orca 화면을 바꾸지 않게). 간격은 timing 으로 줄인다.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const orcaLink = require('../src/orca');

const FAST = { tick: 20, minGap: 40, itemGap: 100, scale: 0.01, start: 10 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 3000, what = '조건') {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return; await sleep(10); }
  throw new Error(what + ' 을(를) ' + ms + 'ms 안에 못 봤다');
}

const agent = (id, kind, state, extra = {}) => ({
  orcaSessionId: id, kind, agent: 'claude', state, hostId: 'local',
  worktreeId: kind === 'bothome' ? 'folder:f-' + id : 'repo1::C:/work/' + id,
  workspace: 'ws-' + id, title: 't-' + id, paneKey: 'tab-' + id + ':leaf-' + id, updatedAt: Date.now(), ...extra,
});

/** 가짜 CLI — 지금 상태(world)를 JSON 으로 돌려주고 받은 인자를 적어 둔다 */
function fakeCli(world) {
  const calls = [];
  const exec = (bin, args, opts, done) => {
    const cmd = args.slice(0, -1).join(' ');
    calls.push(cmd);
    const cb = (...r) => { calls.push('끝 ' + cmd); done(...r); };
    const slow = args[0] === 'bot' && args[1] === 'item' && world.slow;   // 봇 아이템 읽기가 오래 걸리는 척
    setTimeout(() => {
      if (world.missing) { const e = new Error('spawn ENOENT'); e.code = 'ENOENT'; return cb(e, '', ''); }
      if (world.off) return cb(new Error('exit 1'), JSON.stringify({ ok: false, error: { code: 'runtime_unavailable', message: 'off' } }), '');
      const ok = (result) => cb(null, JSON.stringify({ ok: true, result }), '');
      if (args[0] === 'agent' && args[1] === 'list') return ok({ agents: world.agents });
      if (args[0] === 'bot' && args[1] === 'list') return ok({ bots: world.bots.map((name) => ({ name })) });
      if (args[0] === 'bot' && args[1] === 'item') {
        const bot = args[args.indexOf('--bot') + 1];
        if (world.botFail === bot) return cb(new Error('x'), JSON.stringify({ ok: false, error: { code: 'x', message: 'x' } }), '');
        // 진짜 CLI 처럼 --status 가 없으면 열린 것만 (끝남 · 취소는 빼고)
        return ok({ items: world.items.filter((i) => i.bot === bot && !['done', 'canceled'].includes(i.raw.status)).map((i) => i.raw) });
      }
      if (args[0] === 'terminal' && args[1] === 'list') return ok({ terminals: world.terminals || [] });
      if (args[0] === 'terminal' && args[1] === 'switch') return ok({});
      if (args[0] === 'worktree' && args[1] === 'activate') return ok({});
      return ok({});
    }, slow || 2);
    return { kill() {} };
  };
  return { exec, calls };
}

const item = (bot, uid, title, q, chatId, eventId = 'e1', status = 'needs_you') => ({
  bot, raw: { uid, number: 1, title, status, chat: { id: chatId }, question: status === 'needs_you' ? { eventId, decisions: [{ question: q }] } : null, lastActivityAt: Date.now() },
});

function make(world, extra = {}) {
  const { exec, calls } = fakeCli(world);
  const ev = { agents: [], needs: [], logs: [], lost: 0 };
  const o = orcaLink.create({
    exec, bin: 'fake-orca', timing: FAST, dataDir: path.join(os.tmpdir(), 'deskpet-test-no-orca-data'),
    log: (l) => ev.logs.push(l), idleSec: () => 0,
    onAgents: (changes, list, baseline) => ev.agents.push({ changes, list, baseline }),
    onLost: () => ev.lost++,
    onItems: (fresh, items) => ev.needs.push({ fresh, items }),
    ...extra,
  });
  return { o, ev, calls };
}

test('상태 바뀜 — 기준선은 조용히, 그다음 working → done · blocked · waiting, 허락 뒤 이어서 끝나면 한 턴', async () => {
  const world = { agents: [agent('a', 'terminal', 'done'), agent('b', 'chat', 'done'), agent('c', 'chat', 'working')], bots: [], items: [] };
  const { o, ev } = make(world);
  o.start();
  try {
    await waitFor(() => ev.agents.length >= 1, 2000, '기준선');
    assert.equal(ev.agents[0].baseline, true);
    assert.deepEqual(ev.agents[0].changes, []);

    const all = () => ev.agents.flatMap((x) => x.changes);
    const find = (id, to) => all().find((c) => c.agent.orcaSessionId === id && c.to === to);

    world.agents = [agent('a', 'terminal', 'working'), agent('b', 'chat', 'working'), agent('c', 'chat', 'done')];
    await waitFor(() => find('a', 'working') && find('c', 'done'), 2000, 'working · done');
    assert.equal(find('c', 'done').sec, null, '기준선에서 이미 일하던 것은 걸린 시간을 모른다');

    world.agents = [agent('a', 'terminal', 'blocked'), agent('b', 'chat', 'waiting'), agent('c', 'chat', 'done')];
    await waitFor(() => find('a', 'blocked') && find('b', 'waiting'), 2000, 'blocked · waiting');
    const startedAt = o.workStart('a');
    assert.ok(startedAt > 0);

    world.agents = [agent('a', 'terminal', 'working'), agent('b', 'chat', 'waiting'), agent('c', 'chat', 'done')];
    await waitFor(() => all().filter((c) => c.agent.orcaSessionId === 'a' && c.to === 'working').length === 2, 2000, '허락 뒤 다시 working');
    assert.equal(o.workStart('a'), startedAt, '허락을 기다린 뒤 이어 일해도 시작 시각은 그대로 (한 턴)');

    await sleep(60);
    world.agents = [agent('a', 'terminal', 'done'), agent('b', 'chat', 'waiting'), agent('c', 'chat', 'done')];
    await waitFor(() => find('a', 'done'), 2000, 'a 끝남');
    assert.equal(find('a', 'done').from, 'working');
    assert.ok(find('a', 'done').sec >= 0);

    world.agents = [agent('b', 'chat', 'waiting'), agent('c', 'chat', 'done')];
    await waitFor(() => find('a', 'gone'), 2000, '사라짐');
  } finally { o.stop(); }
});

test('Orca 꺼짐 — 목록을 비우고(lost) 로그는 한 줄, 늘려 가며 쉬고, 다시 켜지면 조용한 기준선', async () => {
  const world = { agents: [agent('a', 'chat', 'working')], bots: [], items: [] };
  const { o, ev, calls } = make(world);
  o.start();
  try {
    await waitFor(() => ev.agents.length >= 1, 2000, '기준선');
    assert.ok(o.healthy());
    world.off = true;
    await waitFor(() => ev.lost === 1, 2000, 'lost');
    assert.equal(o.agents.length, 0);
    assert.equal(o.healthy(), false, '꺼진 동안은 훅 알림을 생략하지 않는다');
    const before = calls.filter((c) => c === 'agent list').length;
    await sleep(400);
    const during = calls.filter((c) => c === 'agent list').length - before;
    assert.ok(during <= 3, '백오프 — 0.4초에 ' + during + '번 (늘려 가며 쉰다)');
    assert.equal(ev.logs.filter((l) => l.includes('쉼')).length, 1, '쉼 로그는 한 줄');

    world.off = false;
    world.agents = [agent('a', 'chat', 'done')];
    const n = ev.agents.length;
    await waitFor(() => ev.agents.length > n, 3000, '다시 붙음');
    assert.equal(ev.agents[ev.agents.length - 1].baseline, true, '다시 붙으면 기준선 — 그 사이 끝난 걸 알리지 않는다');
    assert.deepEqual(ev.agents[ev.agents.length - 1].changes, []);
  } finally { o.stop(); }
});

test('orca 가 없으면 조용히 쉰다 — 로그 한 줄', async () => {
  const world = { agents: [], bots: [], items: [], missing: true };
  const { o, ev } = make(world);
  o.start();
  try {
    await sleep(300);
    assert.equal(ev.logs.filter((l) => l.includes('쉼')).length, 1);
    assert.equal(ev.agents.length, 0);
    assert.equal(o.healthy(), false);
  } finally { o.stop(); }
});

test('Needs you — 기준선은 조용히, 새로 생긴 것 · 새 질문만 알리고, 한 봇을 못 읽어도 다시 알리지 않는다', async () => {
  const world = {
    agents: [agent('home', 'bothome', 'done')], bots: ['봇A', '봇B'],
    items: [item('봇A', 'u1', '옛 결정', '이미 있던 질문?', 'home')],
  };
  const { o, ev } = make(world);
  o.start();
  try {
    await waitFor(() => ev.needs.length >= 1, 3000, '첫 Needs you');
    assert.deepEqual(ev.needs[0].fresh, [], '켤 때 있던 것은 조용히');
    assert.equal(ev.needs[0].items.length, 1);
    assert.equal(o.items[0].question, '이미 있던 질문?');

    world.items.push(item('봇B', 'u2', '새 결정', '이렇게 할까요?', 'home'));
    await waitFor(() => ev.needs.some((x) => x.fresh.length), 3000, '새 Needs you');
    const fresh = ev.needs.find((x) => x.fresh.length).fresh;
    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].uid, 'u2');
    assert.equal(fresh[0].bot, '봇B');
    assert.equal(fresh[0].chatId, 'home');

    // 봇B 를 못 읽는 동안 u2 가 안 보여도, 다시 읽히면 새 것으로 알리지 않는다
    world.botFail = '봇B';
    const k = ev.needs.length;
    await waitFor(() => ev.needs.length > k + 1, 3000, '봇B 실패 회차');
    world.botFail = null;
    const k2 = ev.needs.length;
    await waitFor(() => ev.needs.length > k2 + 1, 3000, '회복 회차');
    assert.equal(ev.needs.slice(k).filter((x) => x.fresh.length).length, 0, '못 읽은 사이를 새로 생긴 걸로 치지 않는다');

    // 같은 아이템에 새 질문 (이벤트가 바뀜) → 다시 알린다
    world.items[0] = item('봇A', 'u1', '옛 결정', '다른 질문?', 'home', 'e9');
    await waitFor(() => ev.needs.slice(k2).some((x) => x.fresh.some((f) => f.uid === 'u1')), 3000, '새 질문');
  } finally { o.stop(); }
});

test('봇 아이템 — 열린 것은 상태 그대로 다 보이고, 끝나거나 취소되면 빠지고, 알림은 Needs you 만, 못 읽은 봇은 지난 목록 그대로', async () => {
  const world = {
    agents: [agent('home', 'bothome', 'done')], bots: ['봇A', '봇B'],
    items: [item('봇A', 'p1', '진행', '', 'home', 'e1', 'in_progress'), item('봇A', 'p2', '계획', '', 'home', 'e1', 'planned'),
      item('봇B', 'p3', '기다림', '', 'home', 'e1', 'waiting')],
  };
  world.items[2].raw.wait = { text: '자동 게시 30분마다' };
  const { o, ev, calls } = make(world);
  o.start();
  try {
    await waitFor(() => ev.needs.length >= 1, 3000, '첫 회차');
    assert.deepEqual(o.items.map((x) => x.status).sort(), ['in_progress', 'planned', 'waiting']);
    assert.equal(o.items.find((x) => x.uid === 'p3').wait, '자동 게시 30분마다');
    assert.ok(calls.includes('bot item list --bot 봇A --limit 100'), '봇당 한 번, 상태를 고르지 않고 열린 것 전부: ' + calls.join(' / '));
    assert.ok(!calls.some((c) => c.includes('--status')), '상태별로 따로 부르지 않는다');

    // 새 아이템이 진행 중 · 계획으로 생기면 알리지 않는다, Needs you 로 바뀌면 알린다
    world.items.push(item('봇B', 'p4', '새 계획', '', 'home', 'e1', 'planned'));
    await waitFor(() => o.items.some((x) => x.uid === 'p4'), 3000, '새 계획');
    assert.equal(ev.needs.filter((x) => x.fresh.length).length, 0, 'Needs you 가 아니면 알림 없음');
    world.items[0] = item('봇A', 'p1', '진행', '이대로?', 'home', 'e5', 'needs_you');
    await waitFor(() => ev.needs.some((x) => x.fresh.some((f) => f.uid === 'p1')), 3000, 'Needs you 로 바뀜');

    // 끝남 · 취소 → 빠진다
    world.items[1].raw.status = 'done';
    world.items[3].raw.status = 'canceled';
    await waitFor(() => !o.items.some((x) => x.uid === 'p2' || x.uid === 'p4'), 3000, '끝난 · 취소된 것 빠짐');
    assert.deepEqual(o.items.map((x) => x.uid).sort(), ['p1', 'p3']);

    // 봇B 를 못 읽는 동안에도 봇B 아이템은 남는다
    world.botFail = '봇B';
    const k = ev.needs.length;
    await waitFor(() => ev.needs.length > k + 1, 3000, '봇B 실패 회차');
    assert.ok(o.items.some((x) => x.uid === 'p3'), '못 읽은 봇의 아이템을 끝난 것처럼 지우지 않는다');
  } finally { o.stop(); }
});

test('그 세션으로 — 터미널은 terminal switch, 저장소 채팅은 worktree activate, 봇 홈은 창만 (모두 가짜 CLI)', async () => {
  const t = agent('t', 'terminal', 'working');
  const world = {
    agents: [t, agent('c', 'chat', 'done'), agent('h', 'bothome', 'done')], bots: [], items: [],
    terminals: [{ handle: 'term_other', tabId: 'x', leafId: 'y' }, { handle: 'term_T', tabId: 'tab-t', leafId: 'leaf-t' }],
  };
  const { o, ev, calls } = make(world);
  o.start();
  try {
    await waitFor(() => ev.agents.length >= 1, 2000, '기준선');
    assert.deepEqual(await o.focus('t'), { how: 'terminal' });
    assert.ok(calls.includes('terminal switch --terminal term_T'), calls.join(' / '));
    assert.deepEqual(await o.focus('c'), { how: 'worktree' });
    assert.ok(calls.includes('worktree activate --worktree id:repo1::C:/work/c'));
    assert.deepEqual(await o.focus('h'), { how: 'window' });
    assert.equal((await o.focus('nobody')).how, 'window');
  } finally { o.stop(); }
});

test('그 세션으로는 줄을 건너뛴다 — Needs you 회차가 도는 중에도 바로', async () => {
  const world = { agents: [agent('c', 'chat', 'done')], bots: ['봇A', '봇B', '봇C'], items: [], slow: 300 };
  const { o, calls } = make(world);
  o.start();
  try {
    await waitFor(() => calls.includes('bot item list --bot 봇A --limit 100'), 3000, 'Needs you 회차 시작');
    assert.deepEqual(await o.focus('c'), { how: 'worktree' });
    assert.ok(!calls.includes('끝 bot item list --bot 봇A --limit 100'), '읽고 있던 봇 아이템이 끝나기 전에 갔다: ' + calls.join(' / '));
  } finally { o.stop(); }
});

test('봇 홈 채팅이 멈추면 그 봇만 곧 다시 읽는다 (다른 봇의 결정할 것은 그대로)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-orca-data-'));
  fs.writeFileSync(path.join(dir, 'bot-items.sqlite'), 'x');     // 그대로 둔다 → 전체 회차는 안전망(10분 × scale)에만
  const home = agent('h', 'bothome', 'working', { kind: 'chat', workspace: '봇B' });
  const world = { agents: [home], bots: ['봇A', '봇B'], items: [item('봇A', 'u1', 'A 결정', '?', 'x')] };
  const { o, ev, calls } = make(world, { dataDir: dir });
  const reads = (bot) => calls.filter((c) => c === 'bot item list --bot ' + bot + ' --limit 100').length;
  o.start();
  try {
    await waitFor(() => ev.needs.length >= 1, 3000, '첫 Needs you');
    const a = reads('봇A');
    const b = reads('봇B');
    world.items.push(item('봇B', 'u2', 'B 결정', '이렇게 할까요?', 'h'));
    world.agents = [{ ...home, state: 'done' }];
    await waitFor(() => ev.needs.some((x) => x.fresh.some((f) => f.uid === 'u2')), 3000, '봇B 새 결정');
    assert.equal(reads('봇B'), b + 1);
    assert.equal(reads('봇A'), a, '봇A 는 다시 안 읽는다');
    assert.deepEqual(o.items.map((x) => x.uid).sort(), ['u1', 'u2'], '봇A 의 결정할 것은 남는다');
  } finally { o.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('중복 판단(owns) — 세션 id · paneKey · 표식+워크트리 경로만, 표식 없는 경로나 꺼진 동안은 아니다', async () => {
  const world = {
    agents: [agent('chat1', 'chat', 'working'), agent('term1', 'terminal', 'working'), agent('home1', 'bothome', 'done'),
      agent('dup1', 'chat', 'done', { worktreeId: 'repo1::C:/work/dup' }), agent('dup2', 'chat', 'done', { worktreeId: 'repo1::C:/work/dup' })],
    bots: [], items: [],
  };
  const { o, ev } = make(world);
  assert.equal(o.owns({ orcaSession: 'chat1' }, ''), null, '시작 전엔 아무것도 생략하지 않는다');
  o.start();
  try {
    await waitFor(() => ev.agents.length >= 1, 2000, '기준선');
    assert.equal(o.owns({ orcaSession: 'chat1' }, 'C:/elsewhere').orcaSessionId, 'chat1');
    assert.equal(o.owns({ orcaSession: 'home1' }, 'C:/Users/me/.orca/bots/x').orcaSessionId, 'home1', '봇 홈은 id 만으로');
    assert.equal(o.owns({ orcaPane: 'tab-term1:leaf-term1' }, 'C:/elsewhere').orcaSessionId, 'term1', '터미널은 paneKey');
    assert.equal(o.owns({ entry: 'orca' }, 'c:\\work\\term1\\').orcaSessionId, 'term1', '표식 + 같은 워크트리 경로');
    assert.equal(o.owns({}, 'C:/work/term1'), null, '표식이 없으면 경로가 같아도 생략하지 않는다');
    assert.equal(o.owns({ entry: 'orca' }, 'C:/work/dup'), null, '같은 워크트리에 채팅이 둘이면 어느 것인지 모른다');
    assert.equal(o.owns({ orcaSession: 'unknown' }, 'C:/x'), null, '모르는 세션');
    world.off = true;
    await waitFor(() => !o.healthy(), 2000, '꺼짐');
    assert.equal(o.owns({ orcaSession: 'chat1' }, ''), null, 'Orca 가 꺼지면 훅이 다시 알린다');
  } finally { o.stop(); }
});

test('Orca DB 파일이 그대로면 CLI 를 덜 부른다 (바뀌면 바로)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-orca-data-'));
  fs.writeFileSync(path.join(dir, 'agent-session-domain.db'), 'x');
  const world = { agents: [agent('a', 'chat', 'working')], bots: [], items: [] };
  // 파일을 볼 때의 안전망 간격: 일하는 중 3분 × scale(0.01) = 1.8초 — 그 전엔 파일이 바뀔 때만 읽힌다
  const { o, calls } = make(world, { dataDir: dir });
  o.start();
  try {
    await waitFor(() => calls.includes('agent list'), 2000, '첫 읽기');
    const count = () => calls.filter((c) => c === 'agent list').length;
    const n = count();
    await sleep(500);
    assert.equal(count(), n, '파일이 그대로면 안전망 전엔 다시 안 읽는다');
    fs.writeFileSync(path.join(dir, 'agent-session-domain.db-wal'), 'y');            // 채팅 상태
    await waitFor(() => count() > n, 1000, '채팅 DB 가 바뀐 뒤 읽기');
    const m = count();
    await sleep(100);
    fs.mkdirSync(path.join(dir, 'agent-hooks'));
    fs.writeFileSync(path.join(dir, 'agent-hooks', 'last-status.db-wal'), 'z');      // 터미널 에이전트 상태
    await waitFor(() => count() > m, 1000, '터미널 상태 DB 가 바뀐 뒤 읽기');
  } finally { o.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
