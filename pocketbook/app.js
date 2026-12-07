'use strict';

/* ==========================================================================
 * app.js — 页面渲染与交互
 * 依赖：logic.js（纯逻辑）、storage.js（账目/类别持久化）
 * ========================================================================== */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const L = window.PBLogic;
const S = window.PBStorage;

/** HTML 转义：所有用户输入的备注在写入 innerHTML 前都必须经过这里 */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

let records = S.readRecords();          // 刷新后恢复
let categories = S.readCategories();    // 可维护类别
let preview = [];
let listRange = 'today';
let periodMode = 'month';
let periodOffset = 0;
let customStart = '';
let customEnd = '';
let statType = 'expense';
let swipeOpen = null;

/* 手动记账状态 */
let mType = 'expense';
let mCat = '';
let calc = makeCalc();
let catManageType = 'expense';
let editingRecordId = null;

/* 存钱罐状态 */
let piggies = S.readPiggybanks();
let piggyView = 'active';
let editingPiggyId = null;
let activePiggyId = null;
let editingLogId = null;
let moveKind = 'deposit';
let pigIconKey = L.PIGGY_ICONS[0].key;
let pigCalc = makeCalc();
let soundOn = S.readSound();
let audioCtx = null;

/* ---------------- 通用 UI ---------------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2100);
}

let confirmResolve = null;
function askConfirm(opt) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    $('#cfTitle').textContent = opt.title || '确认操作';
    $('#cfMsg').textContent = opt.message || '';
    $('#cfOk').textContent = opt.confirm || '确认';
    $('#cfCancel').textContent = opt.cancel || '取消';
    $('#cfIcon').className = 'dialog-ic' + (opt.danger ? ' danger' : '');
    const extra = $('#cfExtra');
    if (opt.extra) {
      extra.hidden = false;
      extra.textContent = opt.extra.label;
      extra.dataset.value = opt.extra.value;
    } else extra.hidden = true;
    $('#confirmMask').classList.add('show');
  });
}
function answerConfirm(value) {
  $('#confirmMask').classList.remove('show');
  const resolve = confirmResolve;
  confirmResolve = null;
  if (resolve) resolve(value);
}

let inputResolve = null;
function askInput(title, initial) {
  return new Promise(resolve => {
    inputResolve = resolve;
    $('#ipTitle').textContent = title;
    $('#ipInput').value = initial || '';
    $('#inputMask').classList.add('show');
    setTimeout(() => $('#ipInput').focus(), 100);
  });
}
function answerInput(value) {
  $('#inputMask').classList.remove('show');
  const resolve = inputResolve;
  inputResolve = null;
  if (resolve) resolve(value);
}

let iconResolve = null;
let pickedIcon = '';
function askIcon(title, current) {
  return new Promise(resolve => {
    iconResolve = resolve;
    pickedIcon = String(current || '').slice(0, 4);
    $('#iconTitle').textContent = title || '选择图标';
    $('#iconCustom').value = pickedIcon;
    renderIconPicker();
    $('#iconMask').classList.add('show');
  });
}
function renderIconPicker() {
  $('#iconPicker').innerHTML = L.CATEGORY_ICONS.map(ic =>
    `<button type="button" class="icon-option${ic === pickedIcon ? ' active' : ''}" data-icon="${esc(ic)}" aria-label="图标 ${esc(ic)}">${esc(ic)}</button>`
  ).join('');
}
function answerIcon(value) {
  $('#iconMask').classList.remove('show');
  const resolve = iconResolve;
  iconResolve = null;
  if (resolve) resolve(value);
}

function isPage(name) {
  return $(`.page[data-page="${name}"]`).classList.contains('active');
}
function sumCents(list) {
  return list.reduce((a, r) => a + r.amountCents, 0);
}
function catMeta(type, name) {
  return L.findCategory(categories, type, name);
}
function monthExpense() {
  const ym = L.todayStr().slice(0, 7);
  return sumCents(records.filter(r => r.type === 'expense' && r.date.indexOf(ym) === 0));
}
function refreshHeader() {
  $('#topMonthTotal').textContent = '¥' + L.fmtMoney(monthExpense());
}
function refreshDataTip(warning) {
  const warn = warning === undefined ? S.needsBackup(records) : warning;
  const text = `已有 ${records.length} 条账目、${piggies.length} 个存钱罐，数据较多，建议到「设置」导出备份`;
  $$('.data-tip').forEach(el => { el.hidden = !warn; });
  $$('.data-tip-text').forEach(el => { el.textContent = text; });
  $('#settingRecordCount').textContent = records.length;
}

/** 账目唯一写入口 */
function commit(next) {
  const res = S.saveRecords(next);
  if (!res.ok) {
    toast('保存失败：本地存储不可用或空间已满，请先导出备份');
    return false;
  }
  records = next;
  refreshHeader();
  refreshDataTip(res.warning);
  renderList();
  if (isPage('stats')) renderStats();
  return true;
}
function commitCategories(next) {
  const res = S.saveCategories(next);
  if (!res.ok) { toast('类别保存失败，请检查存储空间'); return false; }
  categories = next;
  renderPreview();
  renderManualCats();
  return true;
}

/* ---------------- 智能解析预览 ---------------- */
function renderPreview() {
  $('#previewSec').hidden = preview.length === 0;
  $('#previewCount').textContent = preview.length;
  $('#previewList').innerHTML = preview.map((it, i) => {
    const type = it.type || 'expense';
    const cats = categories[type] || [];
    return `<div class="preview-card">
      <div class="pv-head">
        <span class="pv-index">第 ${i + 1} 笔</span>
        <button class="pv-remove" type="button" data-remove="${i}" aria-label="移除这一笔">×</button>
      </div>
      <div class="pv-grid">
        <label class="pv-field amount"><span>金额（元）</span>
          <input class="pv-amount" data-i="${i}" type="text" inputmode="decimal" maxlength="12" value="${esc(L.centsToYuan(it.amountCents))}"></label>
        <label class="pv-field"><span>类型</span><select class="pv-type" data-i="${i}">
          ${L.TYPE_LIST.map(t => `<option value="${t}"${t === type ? ' selected' : ''}>${L.TYPE_META[t].label}</option>`).join('')}
        </select></label>
        <label class="pv-field"><span>分类</span><select class="pv-cat" data-i="${i}">
          ${cats.map(c => `<option value="${esc(c.name)}"${c.name === it.category ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}
        </select></label>
        <label class="pv-field"><span>日期</span>
          <input class="pv-date" data-i="${i}" type="date" value="${esc(it.date)}"></label>
        <label class="pv-field wide"><span>备注</span>
          <input class="pv-note" data-i="${i}" type="text" maxlength="40" value="${esc(it.note)}"></label>
      </div>
    </div>`;
  }).join('');
}

function doParse() {
  const res = L.parseInput($('#smartInput').value);
  if (!res.ok) { toast(res.error); return; }
  preview = res.items;
  renderPreview();
  $('#previewSec').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function savePreview() {
  for (const it of preview) {
    if (!(it.amountCents > 0)) { toast('请检查金额'); return; }
    if (!L.isValidDate(it.date)) { toast('请检查日期'); return; }
    const type = L.TYPE_LIST.indexOf(it.type) !== -1 ? it.type : 'expense';
    if (!(categories[type] || []).some(c => c.name === it.category)) it.category = '其他';
    it.note = String(it.note || '').trim().slice(0, 40) || '未命名';
  }
  const stamp = new Date().toISOString();
  const rows = preview.map(it => ({
    id: L.makeId(), amountCents: it.amountCents, type: it.type || 'expense',
    category: it.category, note: it.note, date: it.date,
    time: it.time || L.nowTime(), createdAt: stamp
  }));
  if (!commit(records.concat(rows))) return;
  preview = [];
  $('#smartInput').value = '';
  renderPreview();
  toast(`已记 ${rows.length} 笔，共 ¥${L.fmtMoney(sumCents(rows))}`);
}

/* ---------------- 账单列表 + 左滑删除 ---------------- */
function dateLabel(date) {
  const suffix = date.slice(5).replace('-', '月') + '日';
  if (date === L.todayStr()) return '今天 · ' + suffix;
  if (date === L.shiftDate(L.todayStr(), -1)) return '昨天 · ' + suffix;
  return date.replace('-', '年').replace('-', '月') + '日';
}

function recordRow(r) {
  const type = r.type || 'expense';
  const meta = catMeta(type, r.category);
  const sign = L.TYPE_META[type].sign;
  return `<div class="record-swipe" data-id="${esc(r.id)}">
    <button class="record-del" type="button" aria-label="删除这笔账单">删除</button>
    <div class="record-body">
      <span class="rec-ic" style="--c:${meta.color}">${esc(meta.icon)}</span>
      <div class="rec-info">
        <p class="rec-note">${esc(r.note || '未命名')}</p>
        <p class="rec-meta">${esc(L.TYPE_META[type].label)} · ${esc(r.category)} · ${esc(r.date.slice(5))} ${esc(r.time || '')}</p>
      </div>
      <span class="rec-amt ${type}">${sign}¥${L.fmtMoney(r.amountCents)}</span>
    </div>
  </div>`;
}

function renderList() {
  swipeOpen = null;
  const ts = L.todayStr();
  const ym = ts.slice(0, 7);
  let list = listRange === 'today'
    ? records.filter(r => r.date === ts)
    : records.filter(r => r.date.indexOf(ym) === 0);
  list = list.slice().sort((a, b) => {
    const ka = a.date + ' ' + (a.time || '') + ' ' + (a.createdAt || '');
    const kb = b.date + ' ' + (b.time || '') + ' ' + (b.createdAt || '');
    return ka < kb ? 1 : (ka > kb ? -1 : 0);
  });
  const exp = sumCents(list.filter(r => (r.type || 'expense') === 'expense'));
  const inc = sumCents(list.filter(r => r.type === 'income'));
  $('#listSummary').textContent = `${list.length} 笔 · 支出 ¥${L.fmtMoney(exp)} · 收入 ¥${L.fmtMoney(inc)}`;
  $('#listEmpty').hidden = list.length > 0;

  const groups = new Map();
  list.forEach(r => {
    if (!groups.has(r.date)) groups.set(r.date, []);
    groups.get(r.date).push(r);
  });
  let html = '';
  groups.forEach((items, date) => {
    html += `<div class="day-group">
      <div class="day-head"><span>${esc(dateLabel(date))}</span><b>${items.length} 笔</b></div>
      ${items.map(recordRow).join('')}
    </div>`;
  });
  $('#recordList').innerHTML = html;
  bindSwipes();
}

function openRow(row, setX) {
  if (swipeOpen && swipeOpen !== row) {
    swipeOpen.classList.remove('open');
    swipeOpen.querySelector('.record-body').style.transform = 'translateX(0px)';
  }
  row.classList.add('open');
  setX(-84);
  swipeOpen = row;
}
function closeRow(row, setX) {
  row.classList.remove('open');
  setX(0);
  if (swipeOpen === row) swipeOpen = null;
}

function bindSwipes() {
  $$('.record-swipe').forEach(row => {
    const body = row.querySelector('.record-body');
    const del = row.querySelector('.record-del');
    let sx = 0, sy = 0, lastX = 0, base = 0, active = false, lock = null, suppressClick = false;
    const setX = x => { body.style.transform = 'translateX(' + x + 'px)'; };
    body.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      active = true; lock = null;
      sx = e.clientX; sy = e.clientY; lastX = sx;
      base = row.classList.contains('open') ? -84 : 0;
    });
    body.addEventListener('pointermove', e => {
      if (!active) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      if (!lock && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (lock === 'x') {
        lastX = e.clientX;
        let x = base + dx;
        if (x > 0) x = x * 0.22;
        if (x < -84) x = -84 + (x + 84) * 0.22;
        setX(x);
      }
    });
    const end = () => {
      if (!active) return;
      active = false;
      if (lock === 'x') {
        suppressClick = true; // 滑动结束时浏览器仍会派发 click，不能当成点击编辑
        const finalX = base + (lastX - sx);
        if (finalX < -40) openRow(row, setX); else closeRow(row, setX);
      }
      lock = null;
    };
    body.addEventListener('pointerup', end);
    body.addEventListener('pointercancel', end);
    body.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; }
      if (row.classList.contains('open')) { closeRow(row, setX); return; }
      openManual(row.dataset.id);
    });
    del.addEventListener('click', async () => {
      const r = records.find(x => x.id === row.dataset.id);
      if (!r) return;
      const ok = await askConfirm({
        title: '删除这笔账单？',
        message: `「${r.note || '未命名'}」¥${L.fmtMoney(r.amountCents)} 删除后无法恢复。`,
        confirm: '删除', danger: true
      });
      if (ok && commit(records.filter(x => x.id !== r.id))) toast('账单已删除');
    });
  });
}

/* ---------------- 计算器（手动记账 / 存钱罐共用） ---------------- */
function makeCalc() { return { display: '0', accCents: null, op: null, waiting: false, expr: '' }; }
function resetCalc(state) {
  state.display = '0'; state.accCents = null; state.op = null; state.waiting = false; state.expr = '';
}
function paintCalc(state, amountSel, exprSel) {
  $(amountSel).textContent = state.display;
  $(exprSel).textContent = state.expr;
}
function pressCalc(state, k, amountSel, exprSel) {
  const fail = () => { toast('无法计算，请检查除数或金额范围'); resetCalc(state); };
  if (/^\d$/.test(k)) {
    if (state.waiting) { state.display = k; state.waiting = false; }
    else if (state.display === '0') state.display = k;
    else if (state.display.replace('.', '').length < 10) state.display += k;
  } else if (k === '.') {
    if (state.waiting) { state.display = '0.'; state.waiting = false; }
    else if (state.display.indexOf('.') === -1) state.display += '.';
  } else if (k === 'back') {
    if (state.waiting) return;
    state.display = state.display.length > 1 ? state.display.slice(0, -1) : '0';
  } else if (k === 'clear') {
    resetCalc(state);
  } else if (['+', '-', '×', '÷'].indexOf(k) !== -1) {
    const cur = L.toCents(state.display);
    if (cur === null) { toast('金额无效'); return; }
    if (state.accCents !== null && state.op && !state.waiting) {
      const r = L.calcOp(state.accCents, state.op, cur);
      if (r === null) return fail();
      state.accCents = r;
    } else {
      state.accCents = cur;
    }
    state.op = k;
    state.waiting = true;
    state.expr = L.fmtMoney(state.accCents) + ' ' + k;
  } else if (k === '=') {
    if (state.accCents === null || !state.op) return;
    const cur = L.toCents(state.display);
    if (cur === null) return;
    const r = L.calcOp(state.accCents, state.op, cur);
    if (r === null) return fail();
    state.expr = L.fmtMoney(state.accCents) + ' ' + state.op + ' ' + L.fmtMoney(cur) + ' =';
    state.display = L.centsToYuan(r);
    state.accCents = null; state.op = null; state.waiting = true; // 下一次输入重新开始
  }
  paintCalc(state, amountSel, exprSel);
}

function renderManualCats() {
  const list = categories[mType] || [];
  if (!list.some(c => c.name === mCat)) mCat = list.length ? list[0].name : '其他';
  $('#mCats').innerHTML = list.map(c => `
    <button class="cat-chip${c.name === mCat ? ' active' : ''}" data-cat="${esc(c.name)}" type="button">
      <span class="ci">${esc(c.icon)}</span><span>${esc(c.name)}</span>
    </button>`).join('');
}

function openManual(id) {
  editingRecordId = id || null;
  const rec = editingRecordId ? records.find(r => r.id === editingRecordId) : null;
  mType = rec ? rec.type : 'expense';
  if (L.TYPE_LIST.indexOf(mType) === -1) mType = 'expense';
  $$('#mType button').forEach(b => b.classList.toggle('active', b.dataset.t === mType));
  mCat = rec ? rec.category : '';
  $('#mDate').value = rec ? rec.date : L.todayStr();
  $('#mTime').value = rec ? rec.time : L.nowTime();
  $('#mNote').value = rec ? rec.note : '';
  $('#manualTitle').textContent = rec ? '编辑账单' : '手动记一笔';
  $('#mSave').textContent = rec ? '保存修改' : '保存账单';
  resetCalc(calc);
  if (rec) {
    calc.display = L.centsToYuan(rec.amountCents);
    calc.waiting = true; // 下一次按键直接替换原金额
  }
  paintCalc(calc, '#mAmount', '#mExpr');
  renderManualCats();
  $('#manualMask').classList.add('show');
}

function saveManual() {
  const cents = L.toCents(calc.display);
  if (cents === null || cents <= 0) { toast('请输入大于 0 的金额'); return; }
  const date = L.isValidDate($('#mDate').value);
  if (!date) { toast('请选择有效日期'); return; }
  const time = L.isValidTime($('#mTime').value) ? $('#mTime').value : L.nowTime();
  const note = $('#mNote').value.trim().slice(0, 40) || '未命名';
  const old = editingRecordId ? records.find(r => r.id === editingRecordId) : null;
  const row = Object.assign({}, old || {}, {
    id: old ? old.id : L.makeId(), amountCents: cents, type: mType,
    category: mCat || '其他', note, date, time,
    createdAt: old ? old.createdAt : new Date().toISOString()
  });
  const next = old ? records.map(r => r.id === old.id ? row : r) : records.concat([row]);
  if (commit(next)) {
    $('#manualMask').classList.remove('show');
    playSound('save');
    toast(old ? '账单已更新' : `已记 ${L.TYPE_META[mType].label} ¥${L.fmtMoney(cents)}`);
  }
}

/* ---------------- 类别管理 ---------------- */
function openCatManage() {
  catManageType = 'expense';
  $$('#catTypeSeg button').forEach(b => b.classList.toggle('active', b.dataset.t === catManageType));
  renderCatList();
  $('#catMask').classList.add('show');
}
function renderCatList() {
  const list = categories[catManageType] || [];
  $('#catList').innerHTML = list.map(c => `
    <div class="cat-manage-row" data-name="${esc(c.name)}">
      <span class="cat-dot" style="--c:${c.color}"></span>
      <button class="cat-emoji" data-act="icon" aria-label="更换图标" title="更换图标">${esc(c.icon)}</button>
      <span class="cat-name">${esc(c.name)}</span>
      <button class="cat-edit" data-act="edit" aria-label="重命名"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 5.8l3.7 3.7L8 19.7H4.3V16z"/></svg></button>
      <button class="cat-del" data-act="del" aria-label="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l1 13.2h9l1-13.2"/></svg></button>
    </div>`).join('');
}
function addCategory() {
  const name = $('#ipInput').value.trim().slice(0, 8);
  if (!name) { toast('请输入类别名称'); return; }
  if ((categories[catManageType] || []).some(c => c.name === name)) { toast('该类别已存在'); return; }
  const next = JSON.parse(JSON.stringify(categories));
  const c = L.newCategory(catManageType, name, next);
  c.name = name;
  next[catManageType].push(c);
  if (commitCategories(next)) { renderCatList(); toast('类别已添加'); }
}
function handleCatAction(row, act) {
  const oldName = row.dataset.name;
  if (act === 'edit') {
    askInput('重命名类别', oldName).then(async newName => {
      newName = String(newName || '').trim().slice(0, 8);
      if (!newName) return;
      if (newName === oldName) return;
      if ((categories[catManageType] || []).some(c => c.name === newName)) { toast('该类别已存在'); return; }
      const next = JSON.parse(JSON.stringify(categories));
      const c = next[catManageType].find(x => x.name === oldName);
      if (!c) return;
      c.name = newName;
      if (!commitCategories(next)) return;
      const updated = records.map(r => (r.type === catManageType && r.category === oldName)
        ? Object.assign({}, r, { category: newName }) : r);
      commit(updated);
      renderCatList();
      toast('类别已更新');
    });
  } else if (act === 'icon') {
    const currentIcon = ((categories[catManageType] || []).find(x => x.name === oldName) || {}).icon || '📌';
    askIcon(`更换「${oldName}」的图标`, currentIcon).then(icon => {
      icon = String(icon || '').trim().slice(0, 4);
      if (!icon || icon === currentIcon) return;
      const next = JSON.parse(JSON.stringify(categories));
      const c = next[catManageType].find(x => x.name === oldName);
      if (!c) return;
      c.icon = icon;
      if (!commitCategories(next)) return;
      renderCatList();
      renderList();
      if (isPage('stats')) renderStats();
      toast('图标已更新');
    });
  } else if (act === 'del') {
    if (oldName === '其他') { toast('「其他」不可删除'); return; }
    askConfirm({
      title: `删除类别「${oldName}」？`,
      message: '使用该类别的账单会自动归入「其他」，账单本身不会删除。',
      confirm: '删除类别', danger: true
    }).then(ok => {
      if (!ok) return;
      const next = JSON.parse(JSON.stringify(categories));
      next[catManageType] = next[catManageType].filter(c => c.name !== oldName);
      if (!commitCategories(next)) return;
      const updated = records.map(r => (r.type === catManageType && r.category === oldName)
        ? Object.assign({}, r, { category: '其他' }) : r);
      commit(updated);
      renderCatList();
      toast('类别已删除');
    });
  }
}

/* ---------------- 存钱罐 ---------------- */
function activePiggy() { return piggies.find(p => p.id === activePiggyId) || null; }

/** Web Audio 合成提示音，无网络资源；音频不可用时静默降级 */
function playSound(kind) {
  if (!soundOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!audioCtx) audioCtx = new AC();
    if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
    const notes = kind === 'full' ? [784, 988, 1319] : kind === 'withdraw' ? [659, 494] : [659, 880];
    const t0 = audioCtx.currentTime;
    notes.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t0 + i * 0.075;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
      osc.connect(gain); gain.connect(audioCtx.destination);
      osc.start(start); osc.stop(start + 0.18);
    });
  } catch (_) { /* 静默降级，不影响记账 */ }
}

function commitPiggies(next) {
  const res = S.savePiggybanks(next);
  if (!res.ok) { toast('保存失败：本地存储不可用或空间已满'); return false; }
  piggies = next;
  if (res.warning) refreshDataTip(true);
  renderPiggies();
  return true;
}

function renderPiggies() {
  const active = piggies.filter(p => !p.archived);
  $('#piggyTotal').textContent = '¥' + L.fmtMoney(active.reduce((s, p) => s + p.currentCents, 0));
  $('#piggyActiveCount').textContent = active.length;
  $('#piggyFullCount').textContent = active.filter(L.piggyFull).length;
  const list = piggyView === 'archived' ? piggies.filter(p => p.archived) : active;
  $('#piggyEmpty').hidden = list.length > 0;
  $('#piggyEmptyTitle').textContent = piggyView === 'archived' ? '还没有归档的存钱罐' : '还没有存钱罐';
  $('#piggyEmptySub').textContent = piggyView === 'archived'
    ? '归档的存钱罐会出现在这里，数据仍然保留'
    : '给梦想起个名字，从今天开始一点点攒';
  $('#piggyList').innerHTML = list.map(piggyCard).join('');
}

function piggyCard(p) {
  const ic = L.piggyIcon(p.icon);
  const full = L.piggyFull(p);
  const pct = L.piggyProgress(p);
  const last = p.logs[p.logs.length - 1];
  return `<div class="piggy-card${full ? ' full' : ''}${p.archived ? ' archived' : ''}" data-id="${esc(p.id)}">
    <div class="pig-card-head">
      <span class="pig-icon">${esc(ic.emoji)}</span>
      <div class="pig-info">
        <p class="pig-name"><span>${esc(p.name)}</span>${full ? '<span class="full-tag">已存满</span>' : ''}${p.archived ? '<span class="archived-tag">已归档</span>' : ''}</p>
        <p class="pig-date">创建于 ${esc(p.createdDate)}</p>
      </div>
      <button class="pig-more" data-act="manage" aria-label="管理存钱罐">⋯</button>
    </div>
    <div class="pig-amounts">
      <span class="pig-current">¥${L.fmtMoney(p.currentCents)}</span>
      <span class="pig-target">目标 ¥${L.fmtMoney(p.targetCents)} · ${pct}%</span>
    </div>
    <div class="pig-progress"><i style="width:${pct}%"></i></div>
    <div class="pig-meta">
      <span>已存 <b>${p.depositCount}</b> 笔 · 已取 <b>${p.withdrawCount}</b> 笔</span>
      <span>${esc(last ? last.note : '还没有记录')}</span>
    </div>
    <div class="pig-actions">
      <button class="pg-out" data-act="open" type="button">看明细</button>
      <button class="pg-out" data-act="withdraw" type="button">取出</button>
      <button class="pg-in${p.archived ? ' archived' : ''}" data-act="deposit" type="button">存入</button>
    </div>
  </div>`;
}

function renderPiggyIcons() {
  $('#pfIcons').innerHTML = L.PIGGY_ICONS.map(i => `
    <button type="button" class="pig-icon-chip${i.key === pigIconKey ? ' active' : ''}" data-icon="${esc(i.key)}">
      <em>${esc(i.emoji)}</em><span>${esc(i.label)}</span>
    </button>`).join('');
}

function openPiggyForm(id) {
  editingPiggyId = id || null;
  const p = id ? piggies.find(x => x.id === id) : null;
  $('#pfTitle').textContent = p ? '编辑存钱罐' : '新建存钱罐';
  $('#pfName').value = p ? p.name : '';
  $('#pfTarget').value = p ? L.centsToYuan(p.targetCents) : '';
  pigIconKey = p ? p.icon : L.PIGGY_ICONS[0].key;
  $('#pfCreated').textContent = p ? `创建于 ${p.createdDate}` : '创建时间：今天';
  renderPiggyIcons();
  $('#pfMask').classList.add('show');
  if (!p) setTimeout(() => $('#pfName').focus(), 140);
}

function savePiggyForm() {
  const name = $('#pfName').value.trim().slice(0, 12);
  if (!name) { toast('请填写存钱罐名字'); return; }
  const cents = L.toCents($('#pfTarget').value);
  if (cents === null || cents <= 0) { toast('请填写大于 0 的目标金额'); return; }
  const old = editingPiggyId ? piggies.find(x => x.id === editingPiggyId) : null;
  const bank = L.makePiggy({
    id: old ? old.id : L.makeId(), name, icon: pigIconKey, targetCents: cents,
    currentCents: old ? old.currentCents : 0, logs: old ? old.logs : [],
    createdAt: old ? old.createdAt : new Date().toISOString(),
    createdDate: old ? old.createdDate : L.todayStr(),
    archived: old ? old.archived : false, archivedAt: old ? old.archivedAt : ''
  });
  const next = old ? piggies.map(x => x.id === old.id ? bank : x) : piggies.concat([bank]);
  if (!commitPiggies(next)) return;
  $('#pfMask').classList.remove('show');
  playSound('save');
  toast(old ? '存钱罐已更新' : '存钱罐已创建');
  if (activePiggyId === bank.id && $('#pdMask').classList.contains('show')) renderPiggyDetail();
}

function openPiggyMove(id, kind, logId) {
  const p = piggies.find(x => x.id === id);
  if (!p) return;
  activePiggyId = id;
  editingLogId = logId || null;
  const g = editingLogId ? p.logs.find(x => x.id === editingLogId) : null;
  moveKind = g ? g.kind : (kind === 'withdraw' ? 'withdraw' : 'deposit');
  $('#pmBank').textContent = `${L.piggyIcon(p.icon).emoji} ${p.name} · 当前 ¥${L.fmtMoney(p.currentCents)} / 目标 ¥${L.fmtMoney(p.targetCents)}`;
  $$('#pmKind button').forEach(b => b.classList.toggle('active', b.dataset.k === moveKind));
  $('#pmDate').value = g ? g.date : L.todayStr();
  $('#pmTime').value = g ? g.time : L.nowTime();
  $('#pmNote').value = g ? g.note : '';
  updateMoveForm();
  resetCalc(pigCalc);
  if (g) {
    pigCalc.display = L.centsToYuan(g.amountCents);
    pigCalc.waiting = true;
  }
  paintCalc(pigCalc, '#pmAmount', '#pmExpr');
  $('#pmMask').classList.add('show');
}

function updateMoveForm() {
  const p = activePiggy();
  const editing = !!editingLogId;
  $('#pmTitle').textContent = editing ? '编辑记录' : (moveKind === 'withdraw' ? '取出' : '存入');
  $('#pmNoteLabel').textContent = moveKind === 'withdraw' ? '备注（必填）' : '备注（选填）';
  $('#pmNoteLabel').classList.toggle('required', moveKind === 'withdraw');
  $('#pmNote').placeholder = moveKind === 'withdraw' ? '例如：买机票' : '例如：这个月奖金';
  $('#pmAvail').textContent = moveKind === 'withdraw' && p ? '可取出 ¥' + L.fmtMoney(p.currentCents) : '';
  $('#pmSave').textContent = editing ? '保存修改' : (moveKind === 'withdraw' ? '确认取出' : '确认存入');
}

function savePiggyMove() {
  const p = activePiggy();
  if (!p) return;
  const cents = L.toCents(pigCalc.display);
  if (cents === null || cents <= 0) { toast('请输入大于 0 的金额'); return; }
  const note = $('#pmNote').value.trim();
  if (moveKind === 'withdraw' && !note) { toast('取钱必须填写备注'); $('#pmNote').focus(); return; }
  const fields = {
    kind: moveKind, amountCents: cents,
    date: $('#pmDate').value, time: $('#pmTime').value, note
  };
  const res = editingLogId ? L.piggyEditLog(p, editingLogId, fields) : L.piggyApply(p, fields);
  if (!res.ok) { toast(res.error); return; }
  if (!commitPiggies(piggies.map(x => x.id === p.id ? res.bank : x))) return;
  $('#pmMask').classList.remove('show');
  if ($('#pdMask').classList.contains('show')) renderPiggyDetail();
  playSound(res.full ? 'full' : moveKind);
  toast(editingLogId ? '记录已更新' : `${moveKind === 'withdraw' ? '已取出' : '已存入'} ¥${L.fmtMoney(cents)}${res.full ? ' · 目标达成！' : ''}`);
}

function openPiggyDetail(id) {
  activePiggyId = id;
  renderPiggyDetail();
  $('#pdMask').classList.add('show');
}
function renderPiggyDetail() {
  const p = activePiggy();
  if (!p) { $('#pdMask').classList.remove('show'); return; }
  $('#pdTitle').textContent = p.name;
  $('#pdHero').innerHTML = `
    <span class="pig-icon">${esc(L.piggyIcon(p.icon).emoji)}</span>
    <div class="pd-hero-info"><b>${esc(p.name)}</b>
      <p>目标 ¥${L.fmtMoney(p.targetCents)} · ${L.piggyProgress(p)}%${L.piggyFull(p) ? ' · 已存满' : ''}</p></div>
    <div class="pd-hero-num"><b>¥${L.fmtMoney(p.currentCents)}</b><span>目前金额</span></div>`;
  const logs = p.logs.slice().reverse();
  $('#pdCount').textContent = `${p.depositCount + p.withdrawCount} 笔记录`;
  $('#pdLogs').innerHTML = logs.length ? logs.map(g => `
    <div class="pd-row" data-log="${esc(g.id)}" title="点击编辑这笔记录">
      <span class="pd-dot">${g.kind === 'withdraw' ? '取' : '存'}</span>
      <div class="pd-row-info"><b>${esc(g.note || (g.kind === 'withdraw' ? '取出' : '存入'))}</b><span>${esc(g.date)} ${esc(g.time)}</span></div>
      <span class="pd-amt ${g.kind === 'withdraw' ? 'out' : 'in'}">${g.kind === 'withdraw' ? '-' : '+'}¥${L.fmtMoney(g.amountCents)}</span>
    </div>`).join('') : '<p class="pd-empty">还没有存取记录，点下方按钮记第一笔</p>';
}

function openPiggyActions(id) {
  activePiggyId = id;
  const p = activePiggy();
  if (!p) return;
  $('#paArchive').textContent = p.archived ? '恢复为进行中' : '归档';
  $('#paMask').classList.add('show');
}
function archivePiggy() {
  const p = activePiggy();
  if (!p) return;
  const willArchive = !p.archived;
  askConfirm({
    title: willArchive ? '归档这个存钱罐？' : '恢复这个存钱罐？',
    message: willArchive ? `「${p.name}」会移到「已归档」，存取记录会保留。` : `「${p.name}」会回到「进行中」列表。`,
    confirm: willArchive ? '归档' : '恢复'
  }).then(ok => {
    if (!ok) return;
    const nextBank = Object.assign({}, p, {
      archived: willArchive, archivedAt: willArchive ? new Date().toISOString() : ''
    });
    if (!commitPiggies(piggies.map(x => x.id === p.id ? nextBank : x))) return;
    $('#paMask').classList.remove('show');
    $('#pdMask').classList.remove('show');
    playSound('save');
    toast(willArchive ? '已归档' : '已恢复');
  });
}
function deletePiggy() {
  const p = activePiggy();
  if (!p) return;
  askConfirm({
    title: '删除存钱罐？',
    message: `「${p.name}」及 ${p.depositCount + p.withdrawCount} 条存取记录将永久删除，无法恢复。`,
    confirm: '删除', danger: true
  }).then(async ok => {
    if (!ok) return;
    const ok2 = await askConfirm({
      title: '最后确认', message: '真的要删除吗？这一步之后无法撤销。',
      confirm: '确认删除', danger: true
    });
    if (!ok2) return;
    if (!commitPiggies(piggies.filter(x => x.id !== p.id))) return;
    activePiggyId = null;
    $('#paMask').classList.remove('show');
    $('#pdMask').classList.remove('show');
    toast('存钱罐已删除');
  });
}
function renderSoundSwitch() { $('#soundSwitch').classList.toggle('on', soundOn); }

/* ---------------- 统计 ---------------- */
function currentRange() {
  return L.periodRange(periodMode, periodOffset, L.todayStr(), customStart, customEnd);
}
function renderStats() {
  const range = currentRange();
  const list = records.filter(r => L.inRange(r.date, range));
  $('#statPeriod').textContent = range.label;
  $('#periodNav').hidden = periodMode === 'custom';
  $('#customRange').hidden = periodMode !== 'custom';
  $('#nextPeriod').disabled = periodMode !== 'custom' && periodOffset >= 0;

  const exp = sumCents(list.filter(r => (r.type || 'expense') === 'expense'));
  const inc = sumCents(list.filter(r => r.type === 'income'));
  const tr = sumCents(list.filter(r => r.type === 'transfer'));
  const balance = inc - exp;
  $('#statTotal').textContent = '¥' + L.fmtMoney(exp);
  $('#statCount').textContent = `${list.length} 笔账单 · ${range.start} 至 ${range.end}`;
  $('#statIncome').textContent = '¥' + L.fmtMoney(inc);
  $('#statBalance').textContent = (balance < 0 ? '-¥' : '¥') + L.fmtMoney(Math.abs(balance));
  $('#statTransfer').textContent = '¥' + L.fmtMoney(tr);

  const typed = list.filter(r => (r.type || 'expense') === statType);
  const total = sumCents(typed);
  const names = [...new Set(typed.map(r => r.category))];
  const parts = names.map(name => ({ name, cents: sumCents(typed.filter(r => r.category === name)) }))
    .filter(p => p.cents > 0).sort((a, b) => b.cents - a.cents);

  $('#pieCenter').textContent = '¥' + L.fmtMoney(total);
  $('#catEmpty').hidden = parts.length > 0;
  $('#catBreakdown').innerHTML = parts.map(p => {
    const meta = catMeta(statType, p.name);
    const pct = total ? Math.round(p.cents / total * 100) : 0;
    return `<div class="bd-row" style="--c:${meta.color}">
      <span class="bd-dot"></span><span class="bd-name">${esc(p.name)}</span>
      <span class="bd-bar"><i style="width:${pct}%"></i></span>
      <span class="bd-amt">¥${L.fmtMoney(p.cents)}</span>
      <span class="bd-pct">${pct}%</span>
    </div>`;
  }).join('');
  drawPie(parts, total);
}

function drawPie(parts, total) {
  const cv = $('#pieCanvas');
  const cssW = cv.clientWidth || 240;
  if (!cssW) return;
  const size = Math.min(cssW, 240);
  const dpr = window.devicePixelRatio || 1;
  cv.width = Math.round(size * dpr);
  cv.height = Math.round(size * dpr);
  cv.style.height = size + 'px';
  const ctx = cv.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2, cy = size / 2;
  const R = size / 2 - 6, r = Math.round(R * 0.62);
  const css = getComputedStyle(document.documentElement);
  const cardColor = css.getPropertyValue('--card').trim() || '#fff';
  const lineColor = css.getPropertyValue('--line').trim() || '#e6eeed';
  if (!total) {
    ctx.beginPath();
    ctx.arc(cx, cy, (R + r) / 2, 0, Math.PI * 2);
    ctx.lineWidth = R - r;
    ctx.strokeStyle = lineColor;
    ctx.stroke();
    return;
  }
  let angle = -Math.PI / 2;
  parts.forEach(p => {
    const sweep = p.cents / total * Math.PI * 2;
    const end = angle + sweep;
    ctx.beginPath();
    ctx.arc(cx, cy, R, angle, end);
    ctx.arc(cx, cy, r, end, angle, true);
    ctx.closePath();
    ctx.fillStyle = catMeta(statType, p.name).color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = cardColor;
    ctx.stroke();
    angle = end;
  });
}

/* ---------------- 导入 / 导出 ---------------- */
function isIOS() {
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua)
    || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    || /iP(hone|od|ad)/.test(navigator.platform || '');
}
function downloadFile(name, content, mime) {
  let url;
  try { url = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' })); }
  catch (_) { toast('当前浏览器不支持文件下载'); return; }
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a);
  if (isIOS()) {
    a.target = '_blank';
    $('#dlLink').href = url;
    $('#dlLink').textContent = '打开 ' + name;
    $('#dlName').textContent = name;
    $('#downloadMask').classList.add('show');
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 5 * 60 * 1000);
  } else {
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
    toast('已开始下载 ' + name);
  }
}
function exportCSV() {
  const sorted = records.slice().sort((a, b) => a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
  downloadFile(`口袋账本-${L.todayStr()}.csv`, L.buildCSV(sorted), 'text/csv');
}
function exportJSON() {
  const payload = {
    app: 'pocketbook', version: 3, exportedAt: new Date().toISOString(),
    categories, records, piggybanks: piggies
  };
  downloadFile(`口袋账本备份-${L.todayStr()}.json`, JSON.stringify(payload, null, 2), 'application/json');
}
function doImport(items, mode, restoreCats, restorePiggies) {
  const fresh = items.map(it => Object.assign({}, it, { id: L.makeId() }));
  const next = mode === 'merge' ? records.concat(fresh) : fresh;
  if (!commit(next)) return;
  if (mode === 'overwrite' && restoreCats) commitCategories(restoreCats);
  if (restorePiggies && restorePiggies.length) {
    const banks = restorePiggies.map(p => L.makePiggy(Object.assign({}, p, { id: L.makeId() })));
    const merged = mode === 'merge'
      ? piggies.concat(banks.filter(p => !piggies.some(x => x.name === p.name)))
      : banks;
    commitPiggies(merged);
  }
  toast(`已${mode === 'merge' ? '合并' : '覆盖'}导入 ${fresh.length} 条`);
}

/* ---------------- 事件绑定 ---------------- */
function bindEvents() {
  $$('.tab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $$('#listSeg button').forEach(b => b.addEventListener('click', () => {
    listRange = b.dataset.range;
    $$('#listSeg button').forEach(x => x.classList.toggle('active', x === b));
    renderList();
  }));

  $('#parseBtn').addEventListener('click', doParse);
  $('#smartInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); doParse(); }
  });
  $('#btnEmptyTry').addEventListener('click', () => $('#smartInput').focus());
  $('#cancelPreview').addEventListener('click', () => { preview = []; renderPreview(); });
  $('#confirmPreview').addEventListener('click', savePreview);

  $('#previewList').addEventListener('click', async e => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    const i = +btn.dataset.remove;
    const ok = await askConfirm({
      title: '移除这一笔？',
      message: `「${preview[i] ? preview[i].note : ''}」将从待确认列表中移除，尚未写入账本。`,
      confirm: '移除', danger: true
    });
    if (!ok) return;
    preview.splice(i, 1);
    renderPreview();
  });
  $('#previewList').addEventListener('input', e => {
    if (!e.target.classList.contains('pv-note')) return;
    const i = +e.target.dataset.i;
    if (preview[i]) preview[i].note = e.target.value.slice(0, 40);
  });
  $('#previewList').addEventListener('change', e => {
    const t = e.target, i = +t.dataset.i;
    if (!Number.isInteger(i) || !preview[i]) return;
    if (t.classList.contains('pv-amount')) {
      const c = L.toCents(t.value);
      if (c === null || c <= 0) { toast('金额需大于 0'); t.value = L.centsToYuan(preview[i].amountCents); return; }
      preview[i].amountCents = c;
      t.value = L.centsToYuan(c);
    } else if (t.classList.contains('pv-type')) {
      preview[i].type = t.value;
      const list = categories[t.value] || [];
      if (!list.some(c => c.name === preview[i].category)) preview[i].category = list[0] ? list[0].name : '其他';
      renderPreview();
    } else if (t.classList.contains('pv-cat')) {
      preview[i].category = t.value;
    } else if (t.classList.contains('pv-note')) {
      preview[i].note = t.value.slice(0, 40);
    } else if (t.classList.contains('pv-date')) {
      const d = L.isValidDate(t.value);
      if (d) preview[i].date = d;
      t.value = preview[i].date;
    }
  });

  /* 手动记账 */
  $('#btnManual').addEventListener('click', () => openManual());
  $$('#mType button').forEach(b => b.addEventListener('click', () => {
    mType = b.dataset.t;
    $$('#mType button').forEach(x => x.classList.toggle('active', x === b));
    mCat = '';
    renderManualCats();
  }));
  $('#mCats').addEventListener('click', e => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    mCat = btn.dataset.cat;
    renderManualCats();
  });
  $('#keypad').addEventListener('click', e => {
    const btn = e.target.closest('[data-k]');
    if (btn) pressCalc(calc, btn.dataset.k, '#mAmount', '#mExpr');
  });
  $('#mSave').addEventListener('click', saveManual);
  $('#mCatAdd').addEventListener('click', () => {
    askInput('新增类别（' + L.TYPE_META[mType].label + '）', '').then(name => {
      name = String(name || '').trim().slice(0, 8);
      if (!name) return;
      if ((categories[mType] || []).some(c => c.name === name)) { toast('该类别已存在'); return; }
      const next = JSON.parse(JSON.stringify(categories));
      next[mType].push(L.newCategory(mType, name, next));
      if (commitCategories(next)) { mCat = name; renderManualCats(); toast('类别已添加'); }
    });
  });

  /* 类别管理 */
  $('#btnCatManage').addEventListener('click', openCatManage);
  $$('#catTypeSeg button').forEach(b => b.addEventListener('click', () => {
    catManageType = b.dataset.t;
    $$('#catTypeSeg button').forEach(x => x.classList.toggle('active', x === b));
    renderCatList();
  }));
  $('#catList').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (btn) handleCatAction(btn.closest('.cat-manage-row'), btn.dataset.act);
  });
  $('#catAdd').addEventListener('click', () => {
    askInput('新增类别（' + L.TYPE_META[catManageType].label + '）', '').then(name => {
      if (!String(name || '').trim()) return;
      $('#ipInput').value = name;
      addCategory();
    });
  });

  /* 存钱罐 */
  $('#btnPiggyAdd').addEventListener('click', () => openPiggyForm());
  $('#btnPiggyEmptyAdd').addEventListener('click', () => openPiggyForm());
  $$('#piggySeg button').forEach(b => b.addEventListener('click', () => {
    piggyView = b.dataset.v;
    $$('#piggySeg button').forEach(x => x.classList.toggle('active', x === b));
    renderPiggies();
  }));
  $('#piggyList').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = btn.closest('.piggy-card').dataset.id;
    const act = btn.dataset.act;
    if (act === 'manage') openPiggyActions(id);
    else if (act === 'open') openPiggyDetail(id);
    else if (act === 'deposit' || act === 'withdraw') openPiggyMove(id, act);
  });
  $('#pfIcons').addEventListener('click', e => {
    const btn = e.target.closest('[data-icon]');
    if (!btn) return;
    pigIconKey = btn.dataset.icon;
    renderPiggyIcons();
  });
  $('#pfSave').addEventListener('click', savePiggyForm);
  $('#pmKind').addEventListener('click', e => {
    const btn = e.target.closest('[data-k]');
    if (!btn) return;
    moveKind = btn.dataset.k === 'withdraw' ? 'withdraw' : 'deposit';
    $$('#pmKind button').forEach(x => x.classList.toggle('active', x === btn));
    updateMoveForm();
  });
  $('#pmKeypad').addEventListener('click', e => {
    const btn = e.target.closest('[data-k]');
    if (btn) pressCalc(pigCalc, btn.dataset.k, '#pmAmount', '#pmExpr');
  });
  $('#pmSave').addEventListener('click', savePiggyMove);
  $('#pdDeposit').addEventListener('click', () => {
    if (!activePiggyId) return;
    $('#pdMask').classList.remove('show');
    openPiggyMove(activePiggyId, 'deposit');
  });
  $('#pdWithdraw').addEventListener('click', () => {
    if (!activePiggyId) return;
    $('#pdMask').classList.remove('show');
    openPiggyMove(activePiggyId, 'withdraw');
  });
  $('#pdLogs').addEventListener('click', e => {
    const row = e.target.closest('[data-log]');
    if (!row || !activePiggyId) return;
    const p = activePiggy();
    const g = p && p.logs.find(x => x.id === row.dataset.log);
    if (!g) return;
    $('#pdMask').classList.remove('show');
    openPiggyMove(activePiggyId, g.kind, g.id);
  });
  $('#pdManage').addEventListener('click', () => { if (activePiggyId) openPiggyActions(activePiggyId); });
  $('#paEdit').addEventListener('click', () => {
    if (!activePiggyId) return;
    $('#paMask').classList.remove('show');
    $('#pdMask').classList.remove('show');
    openPiggyForm(activePiggyId);
  });
  $('#paArchive').addEventListener('click', archivePiggy);
  $('#paDelete').addEventListener('click', deletePiggy);
  $('#btnSound').addEventListener('click', () => {
    soundOn = !soundOn;
    if (!S.saveSound(soundOn).ok) { toast('音效设置保存失败'); soundOn = !soundOn; }
    renderSoundSwitch();
    if (soundOn) playSound('save');
  });

  /* 统计周期 */
  $$('#periodSeg button').forEach(b => b.addEventListener('click', () => {
    periodMode = b.dataset.p;
    periodOffset = 0;
    $$('#periodSeg button').forEach(x => x.classList.toggle('active', x === b));
    renderStats();
  }));
  $('#prevPeriod').addEventListener('click', () => { periodOffset--; renderStats(); });
  $('#nextPeriod').addEventListener('click', () => { if (periodOffset < 0) { periodOffset++; renderStats(); } });
  $('#applyCustom').addEventListener('click', () => {
    customStart = $('#customStart').value;
    customEnd = $('#customEnd').value;
    renderStats();
  });
  $$('#statTypeSeg button').forEach(b => b.addEventListener('click', () => {
    statType = b.dataset.t;
    $$('#statTypeSeg button').forEach(x => x.classList.toggle('active', x === b));
    renderStats();
  }));

  /* 导入导出 */
  $('#btnExportCsv').addEventListener('click', exportCSV);
  $('#btnExportJson').addEventListener('click', exportJSON);
  $('#btnImport').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    let text;
    try { text = await file.text(); }
    catch (_) { toast('文件读取失败'); return; }
    const looksJson = /\.json$/i.test(file.name) || /^\s*[\[{]/.test(text);
    let restoreCats = null;
    let restorePiggies = null;
    if (looksJson) {
      try {
        const parsed = JSON.parse(text);
        if (parsed && parsed.categories) restoreCats = L.normalizeCategories(parsed.categories);
        if (parsed && Array.isArray(parsed.piggybanks)) {
          restorePiggies = parsed.piggybanks.map(p => L.makePiggy(p));
        }
      } catch (_) { /* 交给 recordsFromJSON 报错 */ }
    }
    const res = looksJson ? L.recordsFromJSON(text) : L.recordsFromCSV(text);
    if (!res.ok) { toast(res.error); return; }
    if (!res.items.length) { toast('文件中没有可用的账目记录'); return; }
    const extraPiggy = restorePiggies && restorePiggies.length
      ? `，并带回 ${restorePiggies.length} 个存钱罐` : '';
    const choice = await askConfirm({
      title: '导入账目',
      message: `解析到 ${res.items.length} 条有效记录。合并会保留现有 ${records.length} 条；覆盖会清空现有数据${restoreCats ? '与类别设置' : ''}${extraPiggy}。`,
      confirm: '合并导入', extra: { label: '覆盖导入', value: 'overwrite' }, danger: true
    });
    if (choice === true) doImport(res.items, 'merge', null, restorePiggies);
    else if (choice === 'overwrite') {
      const ok = await askConfirm({
        title: '再次确认覆盖',
        message: `现有 ${records.length} 条记录将被全部删除并替换为 ${res.items.length} 条${restorePiggies ? '，存钱罐也会被替换' : ''}，此操作不可撤销。`,
        confirm: '确认覆盖', danger: true
      });
      if (ok) doImport(res.items, 'overwrite', restoreCats, restorePiggies);
    }
  });

  $('#btnClear').addEventListener('click', async () => {
    const ok = await askConfirm({
      title: '清空所有数据？',
      message: `现有 ${records.length} 条账目和 ${piggies.length} 个存钱罐将被永久删除，无法恢复。建议先导出备份。`,
      confirm: '确认清空', danger: true
    });
    if (!ok) return;
    const ok2 = await askConfirm({
      title: '最后确认', message: '真的要清空吗？这一步之后无法撤销。',
      confirm: '清空全部', danger: true
    });
    if (!ok2 || !commit([])) return;
    if (!commitPiggies([])) { toast('账目已清空，存钱罐保存失败，请重试'); return; }
    activePiggyId = null;
    toast('数据已清空');
  });

  /* 弹窗 */
  $('#cfCancel').addEventListener('click', () => answerConfirm(false));
  $('#cfOk').addEventListener('click', () => answerConfirm(true));
  $('#cfExtra').addEventListener('click', e => answerConfirm(e.currentTarget.dataset.value));
  $('#confirmMask').addEventListener('click', e => { if (e.target === $('#confirmMask')) answerConfirm(false); });
  $('#ipCancel').addEventListener('click', () => answerInput(null));
  $('#ipOk').addEventListener('click', () => answerInput($('#ipInput').value));
  $('#ipInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); answerInput(e.target.value); }
  });
  $('#inputMask').addEventListener('click', e => { if (e.target === $('#inputMask')) answerInput(null); });
  $('#iconPicker').addEventListener('click', e => {
    const btn = e.target.closest('[data-icon]');
    if (!btn) return;
    pickedIcon = btn.dataset.icon;
    $('#iconCustom').value = pickedIcon;
    renderIconPicker();
  });
  $('#iconCancel').addEventListener('click', () => answerIcon(null));
  $('#iconOk').addEventListener('click', () => answerIcon($('#iconCustom').value || pickedIcon));
  $('#iconMask').addEventListener('click', e => { if (e.target === $('#iconMask')) answerIcon(null); });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if ($('#confirmMask').classList.contains('show')) answerConfirm(false);
    if ($('#inputMask').classList.contains('show')) answerInput(null);
    if ($('#iconMask').classList.contains('show')) answerIcon(null);
    $('#downloadMask').classList.remove('show');
  });
  $$('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('.mask').classList.remove('show')));
  $$('.sheet-mask').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.remove('show'); }));
  $('#dlClose').addEventListener('click', () => $('#downloadMask').classList.remove('show'));
  $('#downloadMask').addEventListener('click', e => { if (e.target === $('#downloadMask')) $('#downloadMask').classList.remove('show'); });
}

function switchTab(name) {
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  $$('.page').forEach(p => p.classList.toggle('active', p.dataset.page === name));
  if (name === 'stats') renderStats();
  if (name === 'book') renderList();
  if (name === 'piggy') renderPiggies();
  window.scrollTo(0, 0);
}

/** 键盘弹出时隐藏底部 Tab，输入框滚动到可视区域 */
function setupKeyboard() {
  const input = $('#smartInput');
  const vv = window.visualViewport;
  const sync = () => { if (vv) document.body.classList.toggle('kb-open', vv.height < window.innerHeight - 120); };
  if (vv) { vv.addEventListener('resize', sync); vv.addEventListener('scroll', sync); }
  else input.addEventListener('focus', () => document.body.classList.add('kb-open'));
  input.addEventListener('focus', () => setTimeout(() => input.scrollIntoView({ block: 'start', behavior: 'smooth' }), 280));
  input.addEventListener('blur', () => setTimeout(() => { if (vv) sync(); else document.body.classList.remove('kb-open'); }, 200));
}

/* ---------------- 初始化 ---------------- */
function init() {
  const badRecords = S.consumeCorruption();
  const badPiggies = S.consumeCorruption('piggy');
  if (badRecords || badPiggies) {
    toast(badRecords && badPiggies ? '本地数据读取失败，已按空数据启动'
      : (badRecords ? '账目读取失败，已按空账本启动' : '存钱罐读取失败，已按空列表启动'));
  }
  $('#customStart').value = L.shiftDate(L.todayStr(), -30);
  $('#customEnd').value = L.todayStr();
  customStart = $('#customStart').value;
  customEnd = $('#customEnd').value;
  refreshHeader();
  refreshDataTip();
  renderPreview();
  renderList();
  renderSoundSwitch();
  renderPiggies();
  bindEvents();
  setupKeyboard();
  switchTab('book');

  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const redraw = () => { if (isPage('stats')) renderStats(); };
    if (mq.addEventListener) mq.addEventListener('change', redraw);
    else if (mq.addListener) mq.addListener(redraw);
  }
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (isPage('stats')) renderStats(); }, 160);
  });
}
init();
