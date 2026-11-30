/**
 * 훅 → 알림 서버 시험 — Orca 표식(헤더)이 앱까지 오는지. 실제 ~/.claude · ~/.gemini 는 건드리지 않는다
 * (훅 스크립트는 문자열로 만들어 임시 폴더에서 돌린다).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFile } = require('child_process');
const claudeHooks = require('../src/claude-hooks');
const geminiHooks = require('../src/gemini-hooks');
const notify = require('../src/notify-server');

const IS_WIN = process.platform === 'win32';

function startServer() {
  const got = { claude: [], say: [] };
  return new Promise((resolve) => {
    const server = notify.start(0, (msg) => got.say.push(msg), (ev) => { got.claude.push(ev); return null; }, () => ({ ok: true }));
    server.on('listening', () => resolve({ server, got, port: server.address().port }));
  });
}

function post(port, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, ...headers } }, (res) => {
      res.resume();
      res.on('end', resolve);
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('훅 스크립트가 Orca 표식을 헤더로 넘긴다', () => {
  const s = claudeHooks.hookScript(45678);
  for (const [env, header] of [['ORCA_AGENT_SESSION_ID', 'X-Orca-Session'], ['ORCA_PANE_KEY', 'X-Orca-Pane'], ['ORCA_TERMINAL_HANDLE', 'X-Orca-Terminal'], ['CLAUDE_CODE_ENTRYPOINT', 'X-Claude-Entry']]) {
    assert.ok(s.includes('$env:' + env) && s.includes(header), env + ' → ' + header);
  }
  assert.ok(s.includes('$req.Headers.Add'));
});

test('Gemini 훅은 Orca 안이면 orca 표식을 싣는다', () => {
  assert.ok(geminiHooks.hookScript(45678).includes('orca: !!process.env.ORCA_AGENT_SESSION_ID'));
});

test('알림 서버 — /claude 헤더가 ev._via 로, /say 의 orca 표식이 msg.orca 로', async () => {
  const { server, got, port } = await startServer();
  try {
    await post(port, '/claude', { session_id: 's1', hook_event_name: 'Stop', cwd: 'C:/x' }, { 'X-Orca-Session': 'orca-1', 'X-Orca-Pane': 'tab:leaf', 'X-Orca-Terminal': 'term_1', 'X-Claude-Entry': 'orca' });
    await post(port, '/claude', { session_id: 's2', hook_event_name: 'Stop', cwd: 'C:/y' });
    await post(port, '/say', { text: '끝', source: 'Gemini', orca: true });
    await post(port, '/say', { text: '끝', source: 'Gemini' });
    assert.deepEqual(got.claude[0]._via, { orcaSession: 'orca-1', orcaTerminal: 'term_1', orcaPane: 'tab:leaf', entry: 'orca' });
    assert.deepEqual(got.claude[1]._via, { orcaSession: '', orcaTerminal: '', orcaPane: '', entry: '' });
    assert.equal(got.say[0].orca, true);
    assert.equal(got.say[1].orca, undefined);
  } finally { server.close(); }
});

test('실제 훅 스크립트(PowerShell)를 Orca 환경 변수로 돌리면 헤더가 온다', { skip: !IS_WIN && 'PowerShell 훅은 윈도우 전용' }, async () => {
  const { server, got, port } = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-hook-'));
  const script = path.join(dir, 'hook.ps1');
  fs.writeFileSync(script, claudeHooks.hookScript(port), 'utf8');
  const run = (env, body) => new Promise((resolve) => {
    const clean = {};
    for (const [k, v] of Object.entries(process.env)) if (!/^ORCA_/i.test(k) && k !== 'CLAUDE_CODE_ENTRYPOINT') clean[k] = v;
    const p = execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], { env: { ...clean, ...env }, windowsHide: true, timeout: 20000 }, resolve);
    p.stdin.end(JSON.stringify(body));
  });
  try {
    await run({ ORCA_AGENT_SESSION_ID: 'chat-1', CLAUDE_CODE_ENTRYPOINT: 'orca' }, { session_id: 'h1', hook_event_name: 'UserPromptSubmit', cwd: 'C:/a' });
    await run({ ORCA_PANE_KEY: 'tab-9:leaf-9', ORCA_TERMINAL_HANDLE: 'term_9' }, { session_id: 'h2', hook_event_name: 'Stop', cwd: 'C:/b' });
    await run({}, { session_id: 'h3', hook_event_name: 'Stop', cwd: 'C:/c' });
    const by = (sid) => got.claude.find((e) => e.session_id === sid);
    assert.equal(by('h1')._via.orcaSession, 'chat-1');
    assert.equal(by('h1')._via.entry, 'orca');
    assert.equal(by('h2')._via.orcaPane, 'tab-9:leaf-9');
    assert.equal(by('h2')._via.orcaTerminal, 'term_9');
    assert.deepEqual(by('h3')._via, { orcaSession: '', orcaTerminal: '', orcaPane: '', entry: '' });
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
