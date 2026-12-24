/**
 * 자동 시작 바로잡기 (윈도우)
 * -------------------------------------------------------------
 * 시작 항목은 HKCU\...\Run 의 값 하나다 (이름 = AppUserModelId com.chanyoze.deskpet, 내용 = "exe 경로").
 * 포터블 exe 는 업데이트 때 이름이 바뀌고(DeskPet-0.19.1.exe → DeskPet-0.21.1.exe) 옛 exe 는 지워진다.
 * 등록이 옛 경로로 남으면 윈도우를 켜도 앱이 안 뜬다 (2026-11 ~ 12 몇 주씩 꺼져 있었다).
 * app.getLoginItemSettings({ path }) 는 경로가 다르면 아무것도 돌려주지 않아서 옛 등록을 못 본다 → 값을 직접 읽는다.
 *
 * 켤 때마다: 값이 있는데(자동 시작이 켜져 있는데) 지금 exe 가 아니면 지금 exe 로 다시 건다. 값이 없으면(꺼짐) 그대로.
 * electron 을 쓰지 않는다 — 쓰기는 main.js 가 넘긴다 (app.setLoginItemSettings). 시험은 읽기 · 쓰기 모두 가짜 (test/autostart.test.js).
 */
const { execFile } = require('child_process');
const path = require('path');

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const NAME = 'com.chanyoze.deskpet';

/** 등록된 명령 줄 — 없으면 null. exec 는 시험용 (child_process.execFile 대신) */
function readRun(exec = execFile) {
  return new Promise((resolve) => {
    exec('reg', ['query', RUN_KEY, '/v', NAME], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
      const m = !err && /REG_(?:EXPAND_)?SZ[ \t]+(.+)$/m.exec(String(stdout || ''));
      resolve(m ? m[1].trim() : null);
    });
  });
}

/** 명령 줄의 exe 경로 — "C:\a b\x.exe" --arg 또는 C:\x.exe --arg */
function exeOf(cmd) {
  const s = String(cmd || '').trim();
  if (s.startsWith('"')) {
    const end = s.indexOf('"', 1);
    return end > 0 ? s.slice(1, end) : s.slice(1);
  }
  const m = /^(.+?\.exe)(?:\s|$)/i.exec(s);
  return m ? m[1] : s;
}

const same = (a, b) => path.win32.resolve(a).toLowerCase() === path.win32.resolve(b).toLowerCase();

/**
 * @param {object} o
 * @param {() => Promise<string|null>} o.read   등록된 명령 줄
 * @param {(exe: string) => void} o.write       지금 exe 로 다시 건다
 * @param {string} o.exe                        지금 exe (포터블이면 PORTABLE_EXECUTABLE_FILE)
 * @returns {Promise<'off'|'ok'|'fixed'>}
 */
async function fix(o) {
  const cmd = await o.read();
  if (cmd == null) return 'off';
  if (same(exeOf(cmd), o.exe)) return 'ok';
  o.write(o.exe);
  return 'fixed';
}

module.exports = { readRun, exeOf, fix };
