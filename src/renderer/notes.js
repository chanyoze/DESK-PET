/**
 * 화면에 붙는 카드 — 할 일 카드
 * -------------------------------------------------------------
 * (스티커 메모는 여기서 빠졌다 — 한 장이 창 하나라 어느 모니터로든 가고 바로 쓸 수 있다. src/note-window.js)
 * 투명 창 위의 DOM 이다. 평소엔 클릭이 통과하므로, pet.js 의 히트 테스트가 카드 영역을
 * 알 수 있게 hit(x, y) 를 내놓는다 (카드 위에서만 마우스를 받는다).
 *
 *  - 머리줄을 끌어서 옮긴다 (놓으면 위치 저장)
 *  - ‒ 접기 / × 닫기
 *  - 체크박스로 바로 체크, + 로 추가 (todo.md 에 쓴다)
 * 글자 입력은 이 창에서 못 받아서(포커스 없는 창) 편집은 메인이 띄우는 입력 창에서 한다.
 */
(function () {
  'use strict';

  const TODO_SHOW = 12;      // 카드에 보여 줄 항목 수 (나머지는 스크롤)

  const api = () => window.petAPI;
  let layer = null;
  let stage = null;
  let hidden = false;
  let todoCard = { x: null, y: null, collapsed: false, shown: true };
  let todo = { items: [] };
  let botItems = [];         // Orca 봇의 열린 아이템 — { sid, bot, number, title, status, question, wait } (봇 이름 · 상태 순으로 온다)
  let drag = null;
  const els = new Map();     // id → element ('todo' = 할 일 카드)

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  function init(st) {
    stage = st;
    layer = document.createElement('div');
    layer.className = 'notes-layer';
    // 캐릭터 · 말풍선 · 메뉴보다 먼저 넣어서 그 아래에 깔리게 한다
    document.body.insertBefore(layer, document.body.firstChild);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }

  function setStage(st) {
    stage = st;
    render();
  }

  function setData(d) {
    todoCard = { ...todoCard, ...(d.todoCard || {}) };
    hidden = !!d.hidden;
    render();
  }

  function setTodo(t) {
    todo = t || { items: [] };
    render();
  }

  /** Orca 봇 아이템 — 메인이 봇 아이템을 읽을 때마다 보낸다. 끝나거나 취소된 것은 빠져서 온다 */
  function setBotItems(list) {
    botItems = Array.isArray(list) ? list : [];
    render();
  }

  const ITEM_STATUS = { needs_you: '결정할 것', in_progress: '진행 중', waiting: '기다림', planned: '계획' };

  /** 봇 아이템 한 줄 — 누르면 Orca 의 그 봇 채팅으로 (아이템을 바로 여는 CLI 는 없다) */
  function botItemRow(d) {
    const row = document.createElement('div');
    row.className = 'todo-item todo-decision' + (d.status === 'needs_you' ? '' : ' quiet');
    const note = d.status === 'needs_you' ? d.question : d.wait;
    row.title = '눌러서 Orca 로 — ' + d.bot + ' #' + d.number + (note ? ' — ' + note : '');
    const main = document.createElement('div');
    main.className = 'todo-text';
    const t = document.createElement('div');
    t.textContent = d.title;
    main.appendChild(t);
    const q = document.createElement('div');
    q.className = 'todo-detail';
    q.textContent = (ITEM_STATUS[d.status] || d.status) + (note ? ' · ' + note : '');
    main.appendChild(q);
    row.appendChild(main);
    row.addEventListener('mousedown', (e) => e.stopPropagation());
    row.addEventListener('click', () => api().claudeFocus(d.sid));
    return row;
  }

  function setHidden(v) {
    hidden = !!v;
    render();
  }

  /** 기본 자리 — 오른쪽 위 */
  function defaultPos() {
    return { x: stage.workRight - 280, y: stage.workTop + 20 };
  }

  function place(el, x, y) {
    const w = el.offsetWidth || 220, h = el.offsetHeight || 60;
    const cx = clamp(x, stage.workLeft, stage.workRight - w);
    const cy = clamp(y, stage.workTop, stage.ground - Math.min(h, 40));
    el.style.transform = 'translate3d(' + Math.round(cx) + 'px,' + Math.round(cy) + 'px,0)';
    el._pos = { x: cx, y: cy };
  }

  function button(label, title, fn) {
    const b = document.createElement('button');
    b.className = 'card-btn';
    b.textContent = label;
    b.title = title;
    b.addEventListener('mousedown', (e) => e.stopPropagation());
    b.addEventListener('click', (e) => { e.stopPropagation(); fn(b); });
    return b;
  }

  function header(el, title, id, btns) {
    const h = document.createElement('div');
    h.className = 'card-head';
    const t = document.createElement('span');
    t.className = 'card-title';
    t.textContent = title;
    h.appendChild(t);
    for (const b of btns) h.appendChild(b);
    h.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      drag = { id, el, dx: e.clientX - el._pos.x, dy: e.clientY - el._pos.y };
      el.classList.add('dragging');
    });
    el.appendChild(h);
  }

  // ── 할 일 카드 — 날짜별 보기 ─────────────────────────────
  // view: 0 = 오늘, ±n = 며칠 앞뒤, 'backlog' = 언젠가, 'repeat' = 반복 틀
  let view = 0;
  const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const todayStr = () => ymd(new Date());
  const shift = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return ymd(d); };
  const isDay = () => typeof view === 'number';
  const viewDate = () => (isDay() ? shift(view) : null);
  const dueAt = (due) => new Date(due.replace(' ', 'T') + (due.length > 10 ? ':00' : 'T23:59:00')).getTime();

  function dateLabel(ds) {
    const d = new Date(ds + 'T00:00:00');
    const md = (d.getMonth() + 1) + '/' + d.getDate() + '(' + WEEK[d.getDay()] + ')';
    const diff = Math.round((d - new Date(todayStr() + 'T00:00:00')) / 864e5);
    return (diff === 0 ? '오늘 ' : diff === 1 ? '내일 ' : diff === -1 ? '어제 ' : '') + md;
  }

  /** 카드에서 + 를 누르거나 메뉴에서 추가할 때의 기본값 — 지금 보고 있는 날짜 · 언젠가 */
  function addDefaults() {
    return view === 'backlog' ? { backlog: true } : view === 'repeat' ? { repeat: true } : { date: viewDate() };
  }

  /**
   * 항목 한 줄 — 체크박스 · 제목(+설명) · 날짜/기한 칩 · (마우스 올리면) ✎ 수정 · × 지우기(두 번 눌러야)
   * 체크는 체크박스로만 (글을 눌러 실수로 체크되지 않게). 글을 더블클릭해도 수정.
   */
  function itemRow(it, extraTag) {
    const row = document.createElement('div');
    row.className = 'todo-item' + (it.done ? ' done' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = it.done;
    if (it.inRepeat) cb.title = '체크해 두면 쉬기 — 그날 목록에 넣지 않는다';
    cb.addEventListener('change', () => api().todoToggle(it.i, it.text).then(setTodo));
    const main = document.createElement('div');
    main.className = 'todo-text';
    const title = document.createElement('div');
    title.textContent = it.text;
    main.appendChild(title);
    if (it.detail) {
      const d = document.createElement('div');
      d.className = 'todo-detail';
      d.textContent = it.detail;
      main.appendChild(d);
    }
    main.title = '더블클릭해서 수정';
    main.addEventListener('dblclick', () => api().todoEdit(it.i, it.text).then(setTodo));
    row.appendChild(cb);
    row.appendChild(main);
    // 제목 아래 한 줄 — 날짜 · 기한 칩, 마우스를 올리면 수정 · 지우기 (제목이 좁아지지 않게 아래로)
    const meta = document.createElement('div');
    meta.className = 'todo-meta';
    main.appendChild(meta);
    if (extraTag) {
      const t = document.createElement('span');
      t.className = 'chip-date';
      t.textContent = extraTag;
      meta.appendChild(t);
    }
    if (it.due) {
      const c = document.createElement('span');
      const at = dueAt(it.due);
      const left = at - Date.now();
      c.className = 'chip-due' + (!it.done && left < 0 ? ' over' : !it.done && left < 3600e3 ? ' soon' : '');
      const [d, t] = it.due.split(' ');
      c.textContent = '~' + (d === it.date && t ? t : parseInt(d.slice(5, 7), 10) + '/' + parseInt(d.slice(8), 10) + (t ? ' ' + t : ''));
      c.title = '기한 ' + it.due;
      meta.appendChild(c);
    }
    const acts = document.createElement('span');
    acts.className = 'todo-acts';
    acts.appendChild(button('✎', '수정', () => api().todoEdit(it.i, it.text).then(setTodo)));
    acts.appendChild(button('×', '지우기 (한 번 더 누르면 지운다)', (b) => {
      if (b.dataset.armed) { api().todoRemove(it.i, it.text).then(setTodo); return; }
      b.dataset.armed = '1';
      b.textContent = '지울까?';
      b.classList.add('armed');
      row.classList.add('arming');
      setTimeout(() => {
        if (!b.isConnected) return;
        delete b.dataset.armed;
        b.textContent = '×';
        b.classList.remove('armed');
        row.classList.remove('arming');
      }, 3000);
    }));
    meta.appendChild(acts);
    return row;
  }

  function group(body, title, items, tagOf, acts) {
    if (!items.length) return;
    if (title) {
      const h = document.createElement('div');
      h.className = 'todo-group';
      h.textContent = title;
      if (acts) {
        const a = document.createElement('span');
        a.className = 'group-acts';
        acts.forEach((b) => a.appendChild(b));
        h.appendChild(a);
      }
      body.appendChild(h);
    }
    // 안 끝낸 것 먼저
    items.filter((x) => !x.done).concat(items.filter((x) => x.done)).forEach((it) => body.appendChild(itemRow(it, tagOf && tagOf(it))));
  }

  /** 분류별로 묶는다 — 분류 없는 것 먼저, 그다음 파일에 적힌 순서 */
  function byCategory(body, items, afterOther, tagOf) {
    const cats = [...new Set(items.map((x) => x.category).filter(Boolean))];
    // 위에 다른 묶음(밀린 것 · 분류)이 있으면 분류 없는 것에도 제목을 달아 섞여 보이지 않게
    group(body, afterOther || cats.length ? '기타' : null, items.filter((x) => !x.category), tagOf);
    for (const c of cats) group(body, c, items.filter((x) => x.category === c), tagOf);
  }

  /** 반복 틀의 칩 — "평일 17:30" */
  const ruleTag = (x) => (x.repeat ? x.repeat.rule + (x.repeat.time ? ' ' + x.repeat.time : '') : '');

  /** 밀린 것 한꺼번에 — 오늘로 · 언젠가로 · 끝냄 */
  function lateActs(late) {
    const refs = late.map((x) => ({ i: x.i, text: x.text }));
    return [
      button('오늘로', '밀린 것을 모두 오늘로 옮긴다', () => api().todoMove(refs, 'today').then(setTodo)),
      button('언젠가로', '밀린 것을 모두 언젠가(기약 없음)로', () => api().todoMove(refs, 'backlog').then(setTodo)),
      button('끝냄', '밀린 것을 모두 끝낸 걸로 체크', () => api().todoMove(refs, 'done').then(setTodo)),
    ];
  }

  // 날짜 → 언젠가 → 반복 → 날짜
  const NEXT_VIEW = { day: ['언젠가', '기약 없는 일 보기'], backlog: ['반복', '반복 할 일 틀 보기 (매일 · 평일 · 매주 …)'], repeat: ['날짜', '날짜별로 보기'] };
  const viewKind = () => (isDay() ? 'day' : view);
  const nextView = () => (isDay() ? 'backlog' : view === 'backlog' ? 'repeat' : 0);

  function buildTodo() {
    const el = document.createElement('div');
    el.className = 'card todo-card' + (todoCard.collapsed ? ' collapsed' : '');
    const items = todo.items || [];
    const today = todoStr();
    let title, shown;
    if (view === 'backlog') {
      shown = items.filter((x) => x.backlog);
      title = '언젠가 · ' + shown.filter((x) => !x.done).length;
    } else if (view === 'repeat') {
      shown = items.filter((x) => x.inRepeat);
      title = '반복 · ' + shown.filter((x) => !x.done).length;
    } else {
      const ds = viewDate();
      shown = items.filter((x) => !x.backlog && x.date === ds);
      title = dateLabel(ds) + ' · ' + shown.filter((x) => !x.done).length;
    }
    const late = view === 0 ? items.filter((x) => !x.done && !x.backlog && x.date && x.date < today) : [];

    header(el, title, 'todo', [
      button('◀', '전날', () => { view = isDay() ? view - 1 : 0; render(); }),
      button('▶', '다음 날', () => { view = isDay() ? view + 1 : 0; render(); }),
      button(NEXT_VIEW[viewKind()][0], NEXT_VIEW[viewKind()][1], () => { view = nextView(); render(); }),
      button('+', view === 'repeat' ? '반복 할 일 추가' : '할 일 추가 (지금 보는 날짜로)', () => api().todoAdd(addDefaults()).then(setTodo)),
      button(todoCard.collapsed ? '▾' : '‒', todoCard.collapsed ? '펼치기' : '접기', () => {
        todoCard.collapsed = !todoCard.collapsed;
        api().notesSetTodoCard({ collapsed: todoCard.collapsed });
        render();
      }),
      button('×', '카드 닫기 (메뉴에서 다시 켤 수 있다)', () => {
        todoCard.shown = false;
        api().notesSetTodoCard({ shown: false });
        render();
      }),
    ]);
    // 제목을 누르면 오늘로
    el.querySelector('.card-title').addEventListener('click', () => { if (view !== 0) { view = 0; render(); } });

    if (!todoCard.collapsed) {
      const body = document.createElement('div');
      body.className = 'card-body todo-list';
      // 오늘 보기 맨 위 — Orca 봇별 열린 아이템 (결정할 것 · 진행 중 · 기다림 · 계획)
      if (view === 0) {
        let bot = null;
        for (const d of botItems) {
          if (d.bot !== bot) {
            bot = d.bot;
            const h = document.createElement('div');
            h.className = 'todo-group';
            h.textContent = bot + ' ' + botItems.filter((x) => x.bot === bot).length;
            body.appendChild(h);
          }
          body.appendChild(botItemRow(d));
        }
      }
      group(body, late.length ? '밀린 것 ' + late.length : null, late, (x) => parseInt(x.date.slice(5, 7), 10) + '/' + parseInt(x.date.slice(8), 10),
        late.length > 1 ? lateActs(late) : null);
      byCategory(body, shown, late.length > 0, view === 'repeat' ? ruleTag : null);
      if (!late.length && !shown.length && !(view === 0 && botItems.length)) {
        const empty = document.createElement('div');
        empty.className = 'todo-empty';
        empty.textContent = view === 'backlog' ? '기약 없는 일은 여기에 — + 로 추가'
          : view === 'repeat' ? '매일 · 평일 · 매주 · 매월 할 일의 틀 — + 로 추가하면 그날 아침 오늘 목록에 들어가. 체크해 두면 쉬기'
          : '비어 있어 — + 로 추가하면 정각마다 짚어 줄게';
        body.appendChild(empty);
      }
      if (!todoCard.h) body.style.maxHeight = TODO_SHOW * 26 + 'px';   // 크기를 정했으면 그 높이에 맞춘다
      el.appendChild(body);
    }
    return el;
  }
  const todoStr = todayStr;

  function render() {
    if (!layer || !stage) return;
    if (drag) return;                 // 끄는 중엔 다시 그리지 않는다 (놓을 때 그린다)
    layer.innerHTML = '';
    els.clear();
    layer.hidden = hidden;
    if (hidden) return;
    const add = (id, el, pos) => {
      // 저장된 크기 (접혀 있으면 높이는 무시)
      if (pos.w) el.style.width = pos.w + 'px';
      if (pos.h && !el.classList.contains('collapsed')) { el.style.height = pos.h + 'px'; el.classList.add('sized'); }
      if (!el.classList.contains('collapsed')) addGrip(el, id);
      layer.appendChild(el);
      const d = defaultPos();
      place(el, pos.x == null ? d.x : pos.x, pos.y == null ? d.y : pos.y);
      els.set(id, el);
    };
    if (todoCard.shown !== false) add('todo', buildTodo(), todoCard);
  }

  // ── 크기 조절 — 오른쪽 아래 모서리를 끈다 ──────────────────
  const MIN_W = 180, MIN_H = 70;

  function addGrip(el, id) {
    const g = document.createElement('div');
    g.className = 'card-grip';
    g.title = '끌어서 크기 조절';
    g.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      drag = { id, el, resize: true, sx: e.clientX, sy: e.clientY, w: el.offsetWidth, h: el.offsetHeight };
      el.classList.add('dragging');
    });
    el.appendChild(g);
  }

  function onMove(e) {
    if (!drag) return;
    if (drag.resize) {
      // 화면(작업 영역) 밖으로는 못 늘린다
      const p = drag.el._pos;
      const w = clamp(drag.w + e.clientX - drag.sx, MIN_W, stage.workRight - p.x);
      const h = clamp(drag.h + e.clientY - drag.sy, MIN_H, stage.ground - p.y);
      drag.el.style.width = Math.round(w) + 'px';
      drag.el.style.height = Math.round(h) + 'px';
      drag.el.classList.add('sized');
      return;
    }
    place(drag.el, e.clientX - drag.dx, e.clientY - drag.dy);
  }

  function onUp() {
    if (!drag) return;
    const { id, el, resize } = drag;
    drag = null;
    el.classList.remove('dragging');
    const pos = resize
      ? { w: el.offsetWidth, h: el.offsetHeight }
      : { x: Math.round(el._pos.x), y: Math.round(el._pos.y) };
    Object.assign(todoCard, pos);
    api().notesSetTodoCard(pos);
  }

  /** 이 좌표에 카드가 있는지 (끄는 중이면 늘 true) */
  function hit(x, y) {
    if (drag) return true;
    if (hidden || !layer) return false;
    for (const el of els.values()) {
      const p = el._pos;
      if (p && x >= p.x && x <= p.x + el.offsetWidth && y >= p.y && y <= p.y + el.offsetHeight) return true;
    }
    return false;
  }

  /** 새 메모 창을 띄울 자리 (캐릭터 근처, 이 창 안 좌표 — 메인이 화면 좌표로 바꾼다) */
  function spotNear(x) {
    return { x: clamp(x - 110, stage.workLeft + 10, stage.workRight - 250), y: clamp(stage.ground - 320, stage.workTop + 10, stage.ground - 200) };
  }

  window.PetNotes = { init, setStage, setData, setTodo, setBotItems, setHidden, hit, spotNear, addDefaults, get hidden() { return hidden; }, get todoShown() { return todoCard.shown !== false; } };
})();
