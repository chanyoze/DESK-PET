/**
 * src/autostart.js 시험 — 레지스트리는 가짜다 (실제 HKCU Run 키를 읽지도 쓰지도 않는다).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const autostart = require('../src/autostart');

const NOW = 'C:\\Users\\me\\Desktop\\DeskPet-0.22.0.exe';

/** 가짜 Run 키 — 값 하나 (null 이면 등록 없음). 쓰기는 기록만 */
function fakeRun(value) {
  const writes = [];
  return { writes, read: async () => value, write: (p) => { writes.push(p); value = '"' + p + '"'; } };
}

test('업데이트로 지워진 옛 exe 를 가리키면 지금 exe 로 다시 건다', async () => {
  const run = fakeRun('"C:\\Users\\me\\Desktop\\DeskPet-0.19.1.exe"');
  assert.equal(await autostart.fix({ ...run, exe: NOW }), 'fixed');
  assert.deepEqual(run.writes, [NOW]);
  assert.equal(await autostart.fix({ ...run, exe: NOW }), 'ok', '고친 뒤 다시 켜면 그대로');
  assert.equal(run.writes.length, 1);
});

test('지금 exe 그대로면(대소문자 · 따옴표 · 인자 달라도) 건드리지 않는다', async () => {
  for (const v of ['"' + NOW + '"', '"' + NOW.toLowerCase() + '" --hidden', NOW, NOW + ' --x']) {
    const run = fakeRun(v);
    assert.equal(await autostart.fix({ ...run, exe: NOW }), 'ok', v);
    assert.deepEqual(run.writes, []);
  }
});

test('자동 시작이 꺼져 있으면(등록 없음) 켜지 않는다', async () => {
  const run = fakeRun(null);
  assert.equal(await autostart.fix({ ...run, exe: NOW }), 'off');
  assert.deepEqual(run.writes, []);
});

test('readRun — reg query 출력에서 명령 줄을 읽고, 값이 없으면 null', async () => {
  const out = '\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    com.chanyoze.deskpet    REG_SZ    "C:\\Users\\me\\Desktop\\DeskPet-0.21.1.exe"\r\n\r\n';
  let args = null;
  const exec = (file, a, _o, cb) => { args = [file, ...a]; cb(null, out, ''); };
  assert.equal(await autostart.readRun(exec), '"C:\\Users\\me\\Desktop\\DeskPet-0.21.1.exe"');
  assert.deepEqual(args, ['reg', 'query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'com.chanyoze.deskpet']);
  const missing = (_f, _a, _o, cb) => { const e = new Error('exit 1'); e.code = 1; cb(e, '', '오류: 지정된 레지스트리 키 또는 값을 찾을 수 없습니다.'); };
  assert.equal(await autostart.readRun(missing), null);
});

test('exeOf — 따옴표 · 공백 든 경로', () => {
  assert.equal(autostart.exeOf('"C:\\Program Files\\Desk Pet\\DeskPet.exe" --a'), 'C:\\Program Files\\Desk Pet\\DeskPet.exe');
  assert.equal(autostart.exeOf('C:\\x\\DeskPet.exe --a'), 'C:\\x\\DeskPet.exe');
});
