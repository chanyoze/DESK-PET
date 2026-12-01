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

/** 훅을 Orca 밖처럼 깨끗한 환경 + env 로 돌린다 (이 시험을 Orca 안에서 돌려도 섞이지 않게) */
function runHook(file, args, env, body) {
  const clean = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^ORCA_/i.test(k) && k !== 'CLAUDE_CODE_ENTRYPOINT') clean[k] = v;
  return new Promise((resolve) => {
    const p = execFile(file, args, { env: { ...clean, ...env }, windowsHide: true, timeout: 20000 }, resolve);
    p.stdin.end(JSON.stringify(body));
  });
}

test('알림 서버 — /claude 헤더가 ev._via 로, /say 의 orca 표식이 msg.orca 로', async () => {
  const { server, got, port } = await startServer();
  try {
    await post(port, '/claude', { session_id: 's1', hook_event_name: 'Stop', cwd: 'C:/x' }, { 'X-Orca-Session': 'orca-1', 'X-Orca-Pane': 'tab:leaf', 'X-Orca-Terminal': 'term_1', 'X-Claude-Entry': 'orca' });
    await post(port, '/claude', { session_id: 's2', hook_event_name: 'Stop', cwd: 'C:/y' });
    await post(port, '/say', { text: '끝', source: 'Gemini', orca: { pane: 'tab:leaf' } });
    await post(port, '/say', { text: '끝', source: 'Gemini', orca: true });     // 옛 훅 — 표식 없음으로 (알린다)
    assert.deepEqual(got.claude[0]._via, { orcaSession: 'orca-1', orcaTerminal: 'term_1', orcaPane: 'tab:leaf', entry: 'orca' });
    assert.deepEqual(got.claude[1]._via, { orcaSession: '', orcaTerminal: '', orcaPane: '', entry: '' });
    assert.deepEqual(got.say[0].orca, { orcaSession: '', orcaPane: 'tab:leaf' });
    assert.equal(got.say[1].orca, undefined);
  } finally { server.close(); }
});

test('실제 Gemini 훅 스크립트(node)를 Orca 채팅 · 터미널 · 밖에서 돌리면 orca 표식이 그대로 온다', async () => {
  const { server, got, port } = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-gemini-hook-'));
  const script = path.join(dir, 'hook.js');
  fs.writeFileSync(script, geminiHooks.hookScript(port), 'utf8');
  const run = (env, ws) => runHook(process.execPath, [script], env, { terminationReason: 'NO_TOOL_CALL', workspacePaths: [ws] });
  try {
    await run({ ORCA_AGENT_SESSION_ID: 'chat-1' }, 'C:/a');
    await run({ ORCA_PANE_KEY: 'tab-9:leaf-9', ORCA_TERMINAL_HANDLE: 'term_9' }, 'C:/b');
    await run({}, 'C:/c');
    const by = (project) => got.say.find((m) => m.project === project);
    assert.deepEqual(by('a').orca, { orcaSession: 'chat-1', orcaPane: '' });
    assert.deepEqual(by('b').orca, { orcaSession: '', orcaPane: 'tab-9:leaf-9' });
    assert.equal(by('c').orca, undefined);
    assert.equal(by('c').source, 'Gemini');
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('실제 훅 스크립트(PowerShell)를 Orca 환경 변수로 돌리면 헤더가 온다', { skip: !IS_WIN && 'PowerShell 훅은 윈도우 전용' }, async () => {
  const { server, got, port } = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deskpet-hook-'));
  const script = path.join(dir, 'hook.ps1');
  fs.writeFileSync(script, claudeHooks.hookScript(port), 'utf8');
  const run = (env, body) => runHook('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], env, body);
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
