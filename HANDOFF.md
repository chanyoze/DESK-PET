# HANDOFF — 다음 세션에서 이어서 하기

**작성 2026-09-30 · 갱신 2026-11-30(Orca 작업 에이전트) · 버전 0.21.0 (커밋 전)**

집 PC ↔ 회사 PC 세션 사이 인수인계 문서다. 새 세션은 이 파일 → `README.md`(쓰는 법) → `docs/DEVELOPMENT.md`(개발 · 빌드 · 배포) → `docs/ROADMAP.md` 순으로 읽으면 된다.

---

## 1. 지금 상태 한 줄

마리나 · 사마리(Fear & Hunger 2: Termina)가 둘이 같이 돌아다니는 데스크톱 마스코트 + 개인 도구
(Claude Code 알림 · 할 일 · 스티커 메모 · 빌드 알림). 공개 릴리스는 v0.10.0(에셋 없음) 그대로,
**회사 PC 바탕화면엔 개인 빌드 `DeskPet-private-0.14.0.exe`** 가 떠 있다.

2026-09-30 회사 세션에서 한 일 (v0.11 → v0.14, 자세한 건 ROADMAP 각 버전):
- v0.11 Claude Code 알림 연결 버튼 · 자동 시작
- v0.12 Claude 세션 현황 · 그 창으로 가기 · 작업 중 졸기 · `deskpet.ps1`(빌드 · 톰캣 알림) · 커서 놀이 · 메뉴 접기
- 스프라이트 머리 위 1px 선 제거(렌더러) · 팔 잘린 칸 제외(레시피)
- v0.13 할 일 `%APPDATA%\deskpet\todo.md` (일자별 `## 날짜` · 분류 `### 이름` · `## 언젠가` · 기한 `(~15:00)`),
  정각 recap(재촉 한마디) · 기한 알림 · 할 일 카드 · 스티커 메모 · 카드 크기 조절 · 분류 직접 등록
- v0.14 알림 카드(대화 말풍선과 구분) · 놓친 알림 배지 · 트레이 빨간 점 · 윈도우 토스트(허락 · 오류 · 기한 · 빌드 실패만)

## 2. 다음에 할 일

### 2-000000. v0.21 Orca 연동 (2026-11-30, Orca 워크트리 `orca-integration` — **커밋 · 푸시 안 함, 오너 확인 대기**)
오너가 Claude Code CLI 대신 Orca 를 주로 쓴다. 자세한 건 ROADMAP v0.21 · README "Orca 연동".

| 무엇 | 파일 |
|---|---|
| 폴러 (agent list · bot list · bot item list, 한 줄 큐 · 타임아웃 · 백오프 · 기준선) · 그 세션으로 | `src/orca.js` (새 파일) |
| 상태 → `pet:claude` (sid `orca:<id>` · `orcaitem:<uid>`), 메뉴 세션 목록, 중복 생략, 설정 `orcaOn` · `orcaBotHomes` | `src/main.js` "Orca 연동" 구역 |
| 훅이 Orca 표식을 헤더로 (`X-Orca-Session` · `X-Orca-Terminal` · `X-Claude-Entry`) | `src/claude-hooks.js`, `src/notify-server.js` (`ev._via`) |
| Gemini 훅 `orca` 표식 | `src/gemini-hooks.js` |
| Orca 창 앞으로 (`-Proc Orca`) | `src/ps-scripts.js` |
| needs 카드(분홍) · "↗ 눌러서 Orca 로" · 할 일 카드 "결정할 것" | `renderer/pet.js` · `ui.js` · `notes.js` · `style.css` · `settings.html` |

- **중복 확인 결과**: Orca 안의 Claude(채팅 · 터미널 · 봇 홈 모두)가 `~/.claude/settings.json` 의 DeskPet 훅을 실제로 부른다 — deskpet.log 에
  `[claude] 창 찾음: orca-integration Orca.exe` 등. 채팅 환경엔 `ORCA_AGENT_SESSION_ID` · `CLAUDE_CODE_ENTRYPOINT=orca` 가 있다.
  터미널 에이전트엔 `ORCA_AGENT_SESSION_ID` 대신 `ORCA_PANE_KEY` 가 있다 (시험 터미널로 확인) → 훅이 `X-Orca-Pane` 을 넘기고 paneKey 로 짝짓는다.
  훅 알림은 Orca 현황이 그 세션을 보고 있을 때만 생략. 단 **오류(StopFailure) · 허락 요청은 훅으로 알린다** (Orca 엔 오류 상태가 없고, 허락은 Orca 가 늦게 보여 준다) —
  Orca 세션 이름 · `orca:` sid 로 내고, 30초 안에 Orca 쪽 blocked · waiting 이 오면 다시 울리지 않는다
- 격리 하네스로 확인 (`DESKPET_USERDATA` · `USERPROFILE` 격리, 포트 45679): 폴링 · 메뉴 목록 · Needs you 카드 · "결정할 것" · 훅 생략 4가지(세션 id · cwd · 일반 · 모르는 id) · Gemini 생략 ·
  그 세션으로 3가지(terminal switch · worktree activate · 창만) 모두 CLI 결과 ok. **실제 Orca 화면이 그 탭으로 바뀌었는지는 눈으로 못 봤다**
- **비용**: CLI 한 번 = CPU 약 0.5초 · 150MB 잠깐 (Orca.exe 노드 모드). Orca DB 파일 바뀐 시각을 보고 부르게 해서 봇이 바쁠 때 1분에 약 6번(한 코어 5%), 조용할 때 1번쯤.
  간격은 `src/orca.js` 의 `MIN_GAP`(12초) · `ITEM_GAP`(1분) · `maxGap`
- 가짜 CLI 하네스(execFile 바꿔치기)로 확인: 20초 미만 조용 · blocked 주황 · waiting · 20초 이상 끝남 · 허락 뒤 이어서 끝나면 한 턴(35초) · Orca 꺼짐 → 목록 비움 · 다시 켜짐 → 조용한 기준선
- **자동 시험 `npm test`** (2026-11-30) — `test/orca.test.js`(가짜 CLI 로 상태 바뀜 · Needs you · 그 세션으로 · owns · 꺼짐/백오프 · DB 파일 게이트),
  `test/hooks.test.js`(훅 헤더 · 알림 서버 · 실제 PowerShell 훅), `test/e2e.test.js`(격리 앱을 띄워 끝까지 — 하네스 `test/e2e/app/main.js`). 12개, 약 20초.
  PR 마다 `.github/workflows/test.yml`(windows-latest). 시험용 환경 변수 `DESKPET_TEST_ORCA_BIN` · `_DATA` · `_TIMING` 은 main.js 가 orca.js 에 넘긴다
- 시험용 `DESKPET_ORCA_ALERT_EXISTING=1` — 켤 때 이미 있던 Needs you 도 알린다 (평소엔 카드에만 넣고 조용히)
- **못 본 것**: Orca `blocked` 상태(허락 요청이 blocked 로 오는지), 실제 마우스로 카드 · 결정할 것 누르기, exe 빌드

### 2-00000. 클릭 먹통 추적 중 (2026-10-06, 원인 모름 — 커밋만, 버전 0.18.0 그대로)
- 증상: 가끔 캐릭터 · 할 일 카드 · 배지 등 **모든 항목이 클릭 무반응**. 새로고침(트레이 → 캐릭터 → 지금 캐릭터 다시 고르기)하면 풀린다
- 실측(0.18.0): 커서가 카드 위면 창이 "클릭 받음"으로 바뀌고 WindowFromPoint 도 DeskPet, 버튼 DOWN 도 그 위 →
  **클릭은 창까지 가는데 렌더러가 반응 안 함**. 덮는 창 · 숨은 대화상자 · 마우스 캡처 · CPU 부하 · todo.md 반복 쓰기 모두 아님
- 넣은 것: 트레이 "새로고침 (클릭이 안 될 때)"(`reloadPet`), 로그 `[mouse] 누름 x,y 요소` (클릭 받는 중 DOM 누름),
  `[mouse] 입력 안 들어옴 … 맨 위 요소` (클릭 받는 중 커서는 움직이는데 DOM mousemove 가 1.5초 넘게 없음), 렌더러 · GPU 종료/멈춤
- 자동 새로고침은 **넣지 않기로** (사용자 동의) — 원인 모르는 채 넣으면 쓰는 중에 펫이 다시 뜬다
- 재발하면: deskpet.log 에서 그 시각 앞뒤를 본다. "받기 시작"만 있고 "누름" 없음 + "입력 안 들어옴" → 이벤트가 화면까지 안 옴(Chromium 입력),
  "누름" 이 있는데 반응 없음 → 처리 쪽(덮는 요소면 "맨 위 요소"에 나온다)

### 2-00002. 스티커 메모를 윈도우 "스티커 메모" 대신 쓰기 (2026-10-14, **v0.19.0 으로 릴리스**)
사용자 목표: 윈도우 스티커 메모 앱을 **완전히 대체**. 따라 할 것은 다섯 가지로 합의 — 입력(바로 쓰기) · 저장(자동) · 위치(모든 모니터) ·
글자 서식 · 닫기와 삭제 구분. 목록 · 검색 · 이미지 · 동기화는 하지 않는다.
- **1단계**: 메모 한 장 = 창 하나 (`src/note-window.js` · `renderer/note.html` · `preload-note.js`).
  펫 창(`renderer/notes.js`)엔 할 일 카드만 남겼다. notes.json 의 x · y 는 화면 좌표(`abs: true`), 옛 좌표는 처음 읽을 때 한 번 바꾼다.
  글은 렌더러 → 메인 한 방향 (`note:text`, 0.4초 모아서 저장). 밖에서 넣은 메모는 포커스를 뺏지 않는다 (`showInactive`)
- 격리 하네스로 확인: 키 입력 저장 · 다른 모니터 자리 저장 · 접기 · 색 · 숨기기 · 새 메모 · `/note` · 지우기 · 다시 켜도 그대로.
  **사람 손으로 봐야 하는 것**: 실제 마우스로 모니터 사이 끌기, 배율 다른 모니터(회사 PC 왼쪽 150%) 사이 크기, 한글 조합 입력,
  모니터를 뺐을 때 메모 데려오기(`rescue`), 메모 · 캐릭터 · 할 일 카드가 겹칠 때 위아래 순서 (누른 메모가 캐릭터 위로 온다).
  작업 집합으로는 장당 80~90MB 로 보인다 (502 · 595 · 782 · 1010MB). Alt+F4 로는 안 닫히게 막았다 (`close` — 2단계 닫기의 자리).
  옛 좌표 변환은 캐릭터가 주 모니터(원점 0,0)일 때만 돌려 봤다
- 배율 150% 모니터에서 틀 없는 창이 달라는 것보다 1~2px 크게 잡혀 켤 때마다 커지던 것 → `applyBounds` 가 실제 크기를 보고 다시 맞춘다
- **메모 창 한 프로세스로 묶기 (2026-10-14, v0.19.1 로 릴리스)**: 보이지 않는 어미 창(`note-host.html`)이 `window.open` 으로
  메모 창을 연다 (`ensureHost` · `setWindowOpenHandler` · `did-create-window` → `setup`). 6장 띄워도 프로세스 5개 그대로, 작업 집합 1010 → 574MB.
  첫 장에만 어미 프로세스 값(전용 약 30MB)이 든다. 어미가 죽으면 메모 창을 다 치우고 1초 뒤 다시 띄운다 (강제로 죽여 확인).
  같이 고친 것: 접은 메모 제목에 둘째 줄이 붙던 것 (감춘 뒤 innerText 는 줄바꿈이 없다)
- (묶기 전 수치) **메모리**: 메모 한 장에 전용 약 20~30MB (창마다 렌더러 프로세스. 개발 실행 한 번 잰 값 — 0장 224 · 1장 253 · 3장 308 · 6장 327MB).
  줄이려면 메모 창들을 한 프로세스로 묶어야 한다 (window.open 으로 띄우기) — 아직 안 함
- 메모용 입력 창(`editor.html` 의 mode 'note')은 이제 부르는 곳이 없다 (할 일 편집은 그대로 쓴다) — 정리 후보
- **2단계 닫기와 지우기**: × = 닫기(`closed: true`, 창만 없앤다. 빈 메모는 지운다), 🗑 = 지우기(두 번). Alt+F4 도 닫기와 같은 길.
  다시 열기는 트레이 "닫은 메모 (N)" → 하나씩 · 모두 열기 (`noteWindows.closedList · reopen`)
- **3단계 글자 서식**: `contenteditable` + `execCommand` (굵게 · 기울임 · 밑줄 · 취소선 · 글머리표, Ctrl+B · I · U · T · Ctrl+Shift+L).
  서식 줄은 그 메모를 쓰는 동안만 보인다. `html` 은 읽을 때 · 보낼 때 모두 `clean()` 으로 거른다 (태그 화이트리스트, 속성 전부 제거).
  붙여넣기는 글자만. 하네스로 확인: 서식 저장 · 다시 켜도 그대로 · 위험한 html 걸러짐 · 닫기 · 다시 열기
- 트레이 "닫은 메모" 메뉴와 맥에서의 메모 창은 **눈으로 못 봤다** (메뉴는 코드만, 맥은 기기 없음)
- (아래는 계획 때 적은 것) **남은 것**: 2단계 닫기와 삭제 구분(닫힘 상태 + 트레이 "닫은 메모" 로 다시 열기) → 3단계 글자 서식(굵게 · 기울임 · 밑줄 · 취소선 · 글머리표,
  `contenteditable` 은 지금 plaintext-only — 서식 때 `html` 필드를 더하고 `text` 는 밖에서 넣는 것 · 옛 파일용으로 남긴다)

### 2-00001. 빠른 메모 — 쓰던 글 남기기 (2026-10-14 커밋 2be0140 · 버전 0.18.0 그대로)
- 계기: 빠른 메모에 길게 적다가 밖을 눌러 창이 닫히면 글이 통째로 사라졌다 (저장은 Enter · 저장 버튼뿐이었음)
- 고친 것: 글 · 넣을 곳을 고칠 때마다 메인에 맡기고(`memo:draft`) `%APPDATA%\deskpet\memo-draft.json` 에 남긴다 →
  다시 열면 그대로. 저장하거나 새 "지우기" 버튼을 누르면 비운다. `palette:init` 이 `draft` 를 같이 준다
- 격리 하네스로 확인: 닫기 → 다시 열기 복원, 지우기, 저장 뒤 비움. **실행 중인 exe 에는 아직 없다** (다시 빌드해야 들어간다)
- 물어보기 탭의 질문 칸은 그대로다 (닫으면 쓰던 질문은 사라짐)

### 2-0000. 다음 버전(0.18) 준비 — 커밋만, 버전은 0.17.0 그대로 (2026-10-02)

- **캐릭터 주고받기 `.deskpet`** (`src/char-package.js`, IPC `chars:export` · `chars:import`, 설정 창 내보내기 · 가져오기 · 끌어다 놓기).
  사용자가 지인별로 캐릭터를 만들어 건네는 용도. `whatsnew.json` 에 0.18.0 요약은 적어 뒀다 (버전을 올려야 보인다)
- **뒷정리** — 포터블 임시 폴더(강제 종료로 남은 약 330MB씩)를 켤 때 지움, 받다 끊긴 `.part` · 맥 업데이트 임시 폴더 지움.
  회사 PC 에 쌓여 있던 19개 · 약 5.4GB 는 손으로 지웠다
- 회사 PC 윈도우에도 포켓몬 셋을 넣어 줬다 (`%APPDATA%\deskpet\characters\pokemon-*`, 사용자 요청)
- **밖에서 할 일 · 메모 넣기** (2026-10-06) — 알림 서버 `/todo` · `/note` (JSON POST 만, Origin 있으면 거절), `deskpet.ps1 todo · note`
  (-FromFile UTF-8, 결과 UTF-8 출력, 앱 꺼짐 = 종료 코드 3). 다른 세션이 알도록 **전역 `~/.claude/CLAUDE.md`** 를 새로 만들어 적었다
  (회사 PC). 지금 켜진 0.17 의 deskpet.ps1 엔 todo · note 가 없다 → 다음 버전으로 켜야 명령이 생긴다 (그 전엔 CLAUDE.md 의 대비책대로 파일 직접 수정)
- **물어보기** (2026-10-06) — `src/ask.js`, 팔레트 4번째 탭 `Ctrl+Alt+Q`, `claude -p` (도구 없음 · 훅 끔 · 세션 저장 안 함), 답은 캐릭터 카드 →
  팔레트에서 할 일 · 메모로. 설정 askModel. 집 PC 에도 CLAUDE.md 를 같은 내용으로 만들어야 그쪽 세션도 안다

### 2-000. v0.17.0 — 내 그림으로 캐릭터 만들기 (2026-10-02 회사 PC 세션)

- 캐릭터 요청(즌다몬 · 치이카와 · 히사베스(리버스: 1999) · 갈모매 · 늪짱이)은 각자 넣게 하는 방향 (사용자 결정).
  포켓몬은 맥 지인용으로만 최소한(레시피 + 맥 프리셋 autoInstall), 본체는 **내 그림으로 만들기** (`maker-window.js` · `renderer/maker.html`)
- 사용자는 포켓몬에 관심이 없다 — 포켓몬 이름 입력 화면 같은 건 만들지 않았다
- 지인 맥: 0.16 → 0.17 업데이트하면 처음 켤 때 하데리어 · 늪짱이 · 갈모매를 받는다 (윈도우에서 같은 상황을 재현해 확인 —
  옛 "하데리어만" 설정이 있어도 셋 다 보임). 실제 맥에서는 아직 못 봄
- 개인 빌드: 바탕화면 `DeskPet-private-0.16.0.exe` (사용자가 다른 세션으로 옮길 통파일, 할 일 내용은 안 들어감).
  0.17 개인 빌드가 필요하면 `npm run dist:private`
- 앱 안 업데이트(0.15 → 0.16)는 회사 PC 에서 사용자가 직접 해 봤고 43초에 끝까지 잘 됐다 (로그 확인)
- 다음 후보(사용자에게 제안해 둔 것): 할 일 "하루 흐름" — 아침 브리핑 · 퇴근 무렵 마무리 · 항목별 [내일로] · 끝낸 것 보관 + 주간보고 초안

### 2-00. v0.16.0 릴리스 (2026-10-02 회사 PC 세션)

- 0.16.0 으로 올려 푸시 → `release.yml` 이 윈도우 `v0.16.0` · 맥 `mac-v0.16.0` 릴리스. 여기부터 업데이트 알림이 간다
- 이번에 더한 것: **설정 창**(`settings-window.js` · `renderer/settings.html`, main.js 의 `prefs:get/set/action`) ·
  **메뉴 정리**(좌클릭 · 트레이) · **반복 할 일**(`## 반복`, `notesStore.materialize`, 설정 `repeatMade`) ·
  **밀린 것 한꺼번에**(`notesStore.moveItems`, IPC `todo:move`) · **README 나누기**(`docs/DEVELOPMENT.md`)
- 설정 창의 값 중 캐릭터가 들고 있는 것(분위기 · 혼잣말 · 커서 · 움직임 · 단축키 글자)은 `pet:prefs` 로 렌더러에 보낸다.
  메뉴 · 트레이에서 바꿔도 `settings.onSave` 가 떠 있는 설정 창을 다시 그린다
- 움직임(fps) 단계는 `renderer/pet.js` 의 `FPS_TIERS` (가볍게 8/20/30/4 · 보통 12/30/40/6 · 부드럽게 20/40/50/8)
- 회사 PC 바탕화면의 개인 빌드(0.15.0, 사마리 백룸 아이콘)는 0.16.0 공개판으로 업데이트 알림을 받는다 —
  받으면 exe 아이콘만 기본으로 돌아가고 트레이 아이콘 · 캐릭터는 그대로. 개인 빌드로 계속 쓰려면 `npm run dist:private` 로 다시
- 남은 후보: 화면 공유 · 전체화면 때 **자동 숨기기** (사용자: "우선은 괜찮다"), 클립보드 바로 붙여넣기 (사용자: 일단 안 함)

### 2-0. 업데이트 기능 (2026-10-01 회사 PC 세션, v0.16)

- `package.json` 버전을 올려 main 에 푸시 → `release.yml` 이 윈도우 exe(`v버전`) · 맥 zip(`mac-v버전`, `mac.yml` 을 workflow_call 로)
  릴리스를 만든다. 앱(`src/updater.js`)은 3시간마다 확인 → 카드 · 토스트 → 확인 창 → 받기 · sha256 · 교체 · 재시작
- 윈도우 교체는 회사 PC에서 시험용 exe 두 개(0.15.99 → 0.16.0)와 가짜 릴리스 서버로 **끝까지 확인**했다
  (받기 → 옛 앱 꺼짐 → 새 앱 뜸 → 옛 exe 지움, 44초). 맥 교체는 맥이 없어 **시험 못 함** — 첫 맥 업데이트 때 지켜볼 것
- **지금 깔린 앱(회사 0.14 개인 빌드, 맥 친구의 0.15 통파일)엔 업데이트 코드가 없다** → 0.16 은 한 번 손으로 바꿔 줘야 하고,
  그다음부터 알림이 간다. 맥 친구는 0.16 공개 zip 을 받으면 캐릭터는 프리셋 autoInstall 로 다시 받는다 (확인 필요)
- 개인 빌드 exe 도 업데이트하면 공개판(그림 없음)으로 바뀐다 — 캐릭터는 `%APPDATA%\deskpet\characters` 에서 읽으니 괜찮다
- 버전은 0.15.0 그대로 커밋했다 (사용자 결정 — 릴리스는 원할 때 버전을 올려 푸시). 맥 지인용 하데리어 통파일은
  이 커밋으로 다시 빌드해서 사용자에게 넘겼다 (업데이트 코드 포함 → 다음 버전부터 지인에게 알림이 간다)
- **README 맨 위에 "기능 한눈에" 표**가 있다 — 기능을 더하면 거기도 한 줄
- **로그** — 앱이 `%APPDATA%\deskpet\deskpet.log` 에 시작 · 클릭(배지 · 말풍선 · 카드) · 창 찾기 · 창 앞으로 결과를 남긴다.
  "안 눌린다" · "터미널로 안 간다" 같은 말이 나오면 이것부터 볼 것 (2026-10-01: 오래 켜 둔 앱이 클릭을 못 받다가 다시 켜니 풀린 일 — 원인 미상)
- **개인 아이콘** — `%APPDATA%\deskpet\private-icon.png` (회사 PC 엔 사마리 백룸 사진). exe 아이콘(개인 빌드) · 트레이 · 토스트에 쓰인다. 저장소엔 없다
- **도구 팔레트** (2026-10-02) — 빠른 메모 · 클립보드 기록 · 바로가기, 전역 단축키 Ctrl+Alt+Space / V / O.
  **Electron 44 의 clipboard.readText · writeText 는 Promise** 다 — 동기로 쓰면 오류가 난다 (그 탓에 오류 창이 1초마다 쌓였음).
  지금은 메인의 처리 안 된 오류를 창 대신 로그로 남긴다
- **버전은 굵직한 단위로만 올린다** (사용자 방침, 2026-10-01) — 버전을 올려 푸시하면 쓰는 사람 모두(지인 맥 포함)에게
  업데이트 알림이 가므로, 작은 수정은 버전 그대로 커밋만 하고 여러 개 모아서 한 번에 올린다
- **버전을 올릴 땐 `src/whatsnew.json` 에 그 버전 요약부터** (쓰는 사람 말로 2~4줄) — 릴리스 노트 · 업데이트 창 ·
  업데이트 뒤 첫 실행의 "새로 바뀐 것" 창에 그대로 나간다. 0.16.0 요약은 미리 적어 뒀다 (업데이트 · 새로 바뀐 것 · 할 일 설명 · 수정/삭제)

### 2-0-1. 다음 큰 목표 — 가볍게 만들기 (사용자 계획, 2026-10-01)
- 기준선: 메모리 약 390MB(프로세스 4개) · exe 약 100MB · 풀린 크기 376MB(언어 파일 48MB). 계획은 ROADMAP "가볍게 만들기"
- 1단계 Electron 안에서 → 2단계 Tauri 는 **보류 (2026-10-06, 메모리 15~40MB 절약뿐 · 근거는 ROADMAP 2단계)**. 바꿀 때마다 같은 방법으로 재서 비교할 것 (`node tools/measure.js`)
- **1단계 1차 완료 (2026-10-01 회사 PC)**: CPU 19.9 → 6.3% (한 코어), 전용 253 → 135MB, exe 102 → 94.5MB. 표는 ROADMAP.
  프레임 조절(걷기 20 · 서 있기 8fps)이 눈에 끊겨 보이는지는 사용자 확인 대기. 아직 버전은 안 올렸다 (굵직하게 모아서)

### 2-1. 집 PC에서 먼저 — ✅ 1~3 완료 (2026-09-30 집 PC 세션)

> 집 PC 설치본 캐릭터에 claude · recap · clips.run · clips.walk_pistol(마리나) 반영 완료,
> `DeskPet-private-0.14.0.exe` 빌드 후 바탕화면에서 실행 중 (exe 안 캐릭터에 claude 7묶음 · recap 확인).
> **남은 것: 4번(알림 연결하기 버튼 — 사용자)**, 바탕화면의 옛 `DeskPet-private-0.10.0.exe` 는 지워도 된다.

1. `git pull` → `npm install`
2. 집 PC 설치본 `%APPDATA%\deskpet\characters\termina-*\character.json` 에 레시피의
   `manifest.claude` · `manifest.recap` · `manifest.clips.run` · `manifest.clips.walk_pistol` 을 그대로 옮긴다
   (레시피에만 반영된 것 — Claude 대사, recap 대사, 팔 잘린 칸 제외). 다른 키는 건드리지 말 것.
   JSON 은 파싱해서 고치고 역슬래시가 든 내용은 셸 heredoc 말고 편집 도구로 (3절 주의)
3. `npm run dist:private` → 새 exe 로 바꿔 켜기 (머리 위 1px 선 · 알림 카드 등은 코드라 exe 만 새로 만들면 된다)
   - exe 교체할 때 보안 프로그램이 파일을 잠깐 잡고 있을 수 있다 → 앱을 끈 뒤 복사를 재시도
4. exe 메뉴 → Claude Code → **알림 연결하기** (집 PC 의 예전 `say.js` 훅이 새 방식으로 바뀐다. 누르는 건 사용자 몫)
5. todo.md · notes.json 은 PC 마다 따로다 (회사 할 일이 저장소에 안 올라가게 일부러) — 집은 빈 목록에서 시작

### 2-1b. 하데리어 (지인용 포켓몬) — v0.15 완료 (2026-09-30 집 PC)

- `node tools/pmd-import.js tools/recipes/pokemon/herdier.json` → `%APPDATA%\deskpet\characters\pokemon-herdier`
  (PMDCollab 에서 받아 온다 — 인터넷 필요. 회사 PC에서도 같은 명령으로 만들 수 있다)
- 동작 10개 화면 확인 완료. 매핑은 도감 아티팩트(9절)대로, 사용자 확인 받음
- **지인 전달용 통파일 (2026-10-01)**: 집 PC 바탕화면 `DeskPet-mac-pokemon-herdier-0.15.0.zip` — 하데리어만 들어 있고
  목록에도 하데리어만 (`onlyCharacters`), 인터넷 없이 바로 나온다. GitHub 아티팩트는 받은 뒤 지웠다. 릴리스에는 없다
- 맥 빌드(그림 없는 판): 릴리스 `mac-v0.15.0` 의 `DeskPet-mac-0.15.0.zip` (universal, ad-hoc 서명)
  - 그림 없음 (확인함). 처음 켤 때 `autoInstall` 로 PMDCollab 에서 하데리어를 받는다 (`src/pmd.js`, main.js `autoInstallCharacters`)
  - 지인이 할 일: zip 풀기 → 응용 프로그램 폴더로 → 터미널에서 한 번 `xattr -cr /Applications/DeskPet.app` → 실행
  - 다시 빌드: Actions 탭 "Build macOS app" 또는 `gh workflow run mac.yml` (`tools/build-mac.js`, 프리셋 `tools/presets/herdier.json`)
  - 맥에서는 윈도우 전용 기능을 건너뛴다: Claude 훅(ps1) · 그 터미널로 · `deskpet.ps1` · AppUserModelId.
    메뉴의 Claude Code 섹션은 "알림"(시스템 알림 · 최근 알림)만 나온다. Dock 숨김 · 모든 Spaces 에 보이기 · 메뉴바 아이콘 18pt
  - **맥에서 실제로 켜 본 적 없음** — 지인 피드백 필요 (바닥선이 Dock 위에 맞는지, 클릭 통과, 메뉴바 아이콘, 첫 실행 설치)
  - 지인은 AI CLI 를 안 쓴다 (2026-10-01 확인) → 맥용 Claude 훅 · 그 터미널로는 만들지 않는다. 통파일만 전달

### 2-2. 사용자에게 여쭤 둔 것 (답 대기)
- **맥북 대응** — exe 는 윈도우 전용. 맥에서 쓰려면 ① 맥용 훅(sh + curl) ② "그 터미널로" (osascript)
  ③ `deskpet.ps1` 대신 셸 스크립트 ④ Dock 기준 바닥선 확인 ⑤ 맥에서 빌드.
  → ④ ⑤ 와 기본 대응은 2-1b 에서 진행함. ①~③ 은 지인이 AI CLI 를 안 써서 하지 않음

### 2-3. 아직 눈으로 확인 못 한 것 (실제 마우스 · 실제 화면)
- 말풍선(알림 카드) 누르면 Windows Terminal 이 앞으로 오는지, 트레이 빨간 점, 윈도우 토스트 모양
- 자동 시작(재부팅 후), 정각 recap 이 실제 정각에 뜨는지, 카드 드래그 · 크기 조절을 실제 마우스로

### 2-4. 그다음 후보 (우선순위 미정)
- **화면 공유 · 전체화면 앱일 때 자동 숨기기** (지금은 메뉴 · 트레이 "메모 · 카드 숨기기" 로 수동)
  - 후보: `SHQueryUserNotificationState` (koffi 필요) 또는 PowerShell 자식 프로세스로 같은 API 를 2초마다
- 할 일: 캐릭터가 카드로 걸어가 읽어 주기, Claude 작업 로그를 메모로 (밀린 일 옮기기 · 반복은 v0.16 에서 함)
- 칸을 뺀 달리기가 어색하면 남은 칸 수에 맞춰 fps 낮추기
- 방해 금지 시간, 창 제목 표시줄 위 걷기 (ROADMAP Step 3), 파티원 추가(레비 등)

## 3. 회사 PC에서 개발할 때 주의

- **게임이 없어서 캐릭터를 새로 뽑을 수 없다.** 저장소에는 게임 그림이 없다 (`characters/*` gitignore).
  - 코드만 고치는 작업은 기본 캐릭터(파란 고양이)로 확인해도 된다
  - 마리나 · 사마리로 확인하려면 집 PC의 `%APPDATA%\deskpet\characters\termina-marina`, `termina-samarie`
    폴더를 회사 PC의 같은 경로에 복사하면 된다 (개인 용도로만)
- 회사 PC에 설치된 건 `DeskPet-private-0.10.0.exe` (포터블). 설정은 `%APPDATA%\deskpet\settings.json`.
  **개발 버전(`npm start`)과 exe는 같은 설정 폴더를 쓰고 중복 실행이 막혀 있다** → 하나를 끄고 다른 걸 켤 것
- 개인 빌드를 다시 만들려면 캐릭터가 `%APPDATA%\deskpet\characters` 에 있어야 한다 → `npm run dist:private`
- 회사 PC에도 이제 Node(v24)가 있다. 다만 훅은 Node 없이 PowerShell 로 돈다
- Claude 세션 목록은 앱 메모리에만 있다 — 앱을 다시 켜면 비고, 이미 떠 있던 세션은 다음 훅부터 다시 잡힌다
  (시작 시각을 몰라서 첫 Stop 은 "끝났어" 로 말한다)
- 회사 PC 보안 프로그램이 폴더에 숨김+시스템 미끼 파일(`locales\ZULRFF.DOCX`, 같은 이름 두 번)을 끼워 넣어
  포터블 빌드의 7za 가 "Duplicate filename on disk" 로 멈췄다 → `dist:private` 가 윈도우에서 `tools/7za-skip-hidden.cs` 를
  csc 로 컴파일해 그런 파일을 압축에서 뺀다 (지우지는 않는다). 공개 빌드(`npm run dist`)엔 아직 안 붙였다
- 셸 heredoc 안의 `\\` 는 `\` 로 줄어든다 (2026-09-30 README 경로가 깨졌던 원인). 역슬래시가 든 내용은 편집 도구로 쓸 것
- 회사 PC의 exe 는 **관리자 권한으로 떠 있을 수 있어서** 셸에서 끌 수 없다 (액세스 거부). 사용자에게 메뉴 → 종료를 부탁할 것.
  exe 를 끄지 않고 개발 버전을 시험하려면 하네스에서 `app.setPath('userData', 임시폴더)` 후 main 을 require 하고,
  `USERPROFILE` 을 임시 폴더로 바꿔 `~/.claude/settings.json` 도 격리한다 (포트는 설정에서 45679 등으로)

## 4. 절대 하지 말 것

- 게임 · 모드 그림(`characters/termina-*`, 개인 빌드 exe, 움짤)을 **커밋 · 릴리스 · 공유하지 않기**
  - `preset.json`, `dist/` 도 gitignore. 커밋 전에 `git diff --cached --name-only` 로 png 없는지 확인
- 셸 명령 안에 백틱(`)이 들어간 긴 문자열을 넣지 않기 — 2026-09-30에 README 편집 명령이 백틱 때문에
  `npm run dist:private` 를 실제로 실행해 버린 사고가 있었다. 파일 편집은 편집 도구로
- 테스트 스크립트로 **화면 빈 곳을 실제 클릭하지 않기** — 다른 창을 누를 수 있다

## 5. 작업 규칙 (사용자 선호)

- 사용자 대상 설명은 한국어
- 커밋 메시지: `YYYY-MM-DD / 이찬호 / 한 줄 요약` — **AI 표기(Co-Authored-By 등) 넣지 않음**
- 작업 단위마다 문서(README · ROADMAP) 갱신 → 커밋 → 푸시 → 원격 반영 확인
- 파괴적 작업이 아니면 묻지 말고 진행, 끝나면 남은 할 일을 TODO로 정리

## 6. 구조 요약

| 파일 | 역할 |
|---|---|
| `src/main.js` | 창 · 트레이 · 모니터 선택 · 캐릭터 로드 · 리마인더 · **커서 폴링(초당 20번)** · IPC |
| `src/renderer/pet.js` | `Pet` 클래스(한 마리 = 상태 · 물리 · 뷰 · 말풍선 · 혼잣말), 껴안기(`hug`), 둘의 대화(`talk`), 원작처럼 연출(`dark`), 메뉴 |
| `src/renderer/chatter.js` | 혼잣말 · 반응 대사 (셔플 백, 분위기별 대사 섞기) |
| `src/renderer/renderers/sprite-view.js` | 스프라이트 시트 렌더러 (`once` · `mirror` · `bob`) |
| `src/notify-server.js` | 127.0.0.1:45678 알림 서버 (`/say`, `/claude`, `/ping`) |
| `src/claude-hooks.js` | `~/.claude/settings.json` 훅 넣고 빼기 + 훅 스크립트(ps1) 내용. electron 없이 node 로 시험 가능 |
| `src/settings.js` | 설정 저장. 빌드에 `preset.json` 이 있으면 기본값으로 씀 |
| `tools/rpgmv-extract.js` | RPG Maker MV 게임 · 모드에서 레시피대로 캐릭터 추출 (`--mod=`) |
| `tools/build-private.js` | 개인 빌드 (`npm run dist:private`) |
| `tools/recipes/termina/*.json` | 마리나 · 사마리 레시피 (칸 좌표 · 동작 · 대사 · 대화, 그림 없음) |
| `docs/TERMINA-CHARACTERS.md` | 로어 노트 · 대사 규칙 · 분위기 두 가지 · 쓰지 않는 소재 |

## 7. 최근에 고친 버그 (재발하면 여기부터)

- **주 모니터가 아닌 곳에서 캐릭터가 안 눌림** — `setIgnoreMouseEvents` 의 `forward` mousemove 가
  비주 모니터 · 창 이동 후에 끊긴다. 메인이 `screen.getCursorScreenPoint()` 를 폴링해서 `pet:cursor`
  로 넘기는 방식으로 해결 (`bb71957`). **실제 마우스로 누르는 확인은 사용자 몫으로 남아 있다**
  (프로그램으로 흉내 낸 클릭은 창에 도착하지 않아서 검증 불가였다)
- 새로고침(모니터 이동 · 크기 변경) 시 클릭 통과 초기화 — 안 하면 그 모니터 클릭을 앱이 먹는다
- 메뉴를 열면 캐릭터가 drag 상태로 굳던 문제 — 메뉴 동안 idle, `menu.onClose` 에서 재개

## 8. 개발 · 확인에 쓰는 것

```bash
npm start                                   # 개발 실행
npx electron . --start=hug | talk | teleport | nightmare | state:sit | clip:transform | mode:knife
npx electron . --start=claude:done | fail | permission | waiting
npx electron . --shot=out.png,3000          # 창 내용만 PNG로 저장하고 종료
npx electron . --trace                      # 상태 로그
npm run dist                                # 공개 빌드 (에셋 없음)
npm run dist:private                        # 개인 빌드 (에셋 포함, 배포 금지)
```

- 렌더러 디버그: `window.__pets`, `window.__debug = { hug, talk, dark, setCompanion, openMenu(), prefs() }`
- 실행 중인 exe 와 겹치지 않게 시험하려면 `DESKPET_USERDATA=<임시 폴더>` (설정 · 할 일 · 단축키 모두 격리. 다만 개발 폴더의
  `preset.json` 이 기본값으로 섞이고, 전역 단축키 · 45678 포트는 실행 중인 앱이 먼저 잡고 있다)
- 실제 앱을 띄워 조작하는 테스트는 별도 폴더에 `package.json` + `main.js` 를 두고
  `require('<repo>/src/main.js')` 한 뒤 `executeJavaScript` · `sendInputEvent` 로 조작하는 방식을 썼다

## 9. 그 밖의 자료

- 다운로드 페이지: https://chanyoze.github.io/DESK-PET/ (v0.10.0), 릴리스: GitHub Releases v0.10.0
- 스프라이트 도감(개인 참고용 아티팩트): https://claude.ai/artifact/NvSctn7aVcFmP3nd5xQugR — 공유 설정이
  "링크 있는 누구나"였던 적이 있으니 비공개인지 확인
- 하데리어 스프라이트 도감(아티팩트, 비공개): https://claude.ai/artifact/8RhALVocEQtmiZJPYbgF6n
- 커뮤니티용 움짤: 집 PC 바탕화면 `DeskPet-GIF/` (게임 그림 포함, 저장소에 없음)
- 명일방주 캐릭터는 집 PC에서 `"hidden": true` 로 숨겨 둠 (로컬 파일)
