/* ==========================================================================
 * logic.js — 口袋账本核心逻辑（纯函数，无 DOM 依赖）
 * 金额全程使用「整数分」，不参与任何浮点运算。
 * ========================================================================== */
(function (root) {
  'use strict';

  /* ---------------- 记账类型 ---------------- */
  const TYPE_LIST = ['expense', 'income', 'transfer'];
  const TYPE_META = {
    expense: { label: '支出', sign: '-', color: '#f43f5e' },
    income: { label: '收入', sign: '+', color: '#10b981' },
    transfer: { label: '转账', sign: '⇄', color: '#6366f1' }
  };

  /** 默认类别，均可由用户在「设置 → 类别管理」中增删改 */
  const DEFAULT_CATEGORIES = {
    expense: [
      { name: '餐饮', color: '#f59e0b', icon: '🍜' },
      { name: '购物', color: '#ec4899', icon: '🛍️' },
      { name: '服饰', color: '#a855f7', icon: '👕' },
      { name: '日用', color: '#14b8a6', icon: '🧻' },
      { name: '数码', color: '#3b82f6', icon: '💻' },
      { name: '交通', color: '#0ea5e9', icon: '🚌' },
      { name: '娱乐', color: '#8b5cf6', icon: '🎮' },
      { name: '居住', color: '#f97316', icon: '🏠' },
      { name: '医疗', color: '#ef4444', icon: '💊' },
      { name: '教育', color: '#6366f1', icon: '📚' },
      { name: '其他', color: '#64748b', icon: '📌' }
    ],
    income: [
      { name: '工资', color: '#10b981', icon: '💰' },
      { name: '奖金', color: '#f59e0b', icon: '🏆' },
      { name: '兼职', color: '#0ea5e9', icon: '💼' },
      { name: '理财', color: '#8b5cf6', icon: '📈' },
      { name: '红包', color: '#f43f5e', icon: '🧧' },
      { name: '报销', color: '#14b8a6', icon: '🧾' },
      { name: '其他', color: '#64748b', icon: '📌' }
    ],
    transfer: [
      { name: '转出', color: '#f97316', icon: '↗️' },
      { name: '转入', color: '#10b981', icon: '↙️' },
      { name: '信用卡还款', color: '#6366f1', icon: '💳' },
      { name: '其他', color: '#64748b', icon: '📌' }
    ]
  };
  const PALETTE = ['#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#f43f5e', '#64748b'];
  const ICON_POOL = ['📌', '💡', '🎁', '☕', '🚗', '🏠', '📚', '🎵', '✈️', '🐱', '🌱', '💳'];
  /** 类别图标选择器候选，可继续扩充 */
  const CATEGORY_ICONS = [
    '🍜', '🍔', '☕', '🧋', '🎂', '🛍️', '👕', '👟', '🧻', '💻', '📱', '🚌',
    '🚗', '✈️', '🎮', '🎬', '🏠', '💊', '📚', '✏️', '💰', '🏆', '💼', '📈',
    '🧧', '🧾', '🐷', '🙏', '🏦', '🪙', '🎁', '🌱', '🐱', '🐶', '🏀', '🎵',
    '💡', '📌', '❤️', '👶', '🍎', '✈'
  ];

  // 兼容旧版本引用
  const CATEGORY_META = DEFAULT_CATEGORIES.expense.reduce((m, c) => { m[c.name] = c; return m; }, {});
  const CATEGORY_LIST = DEFAULT_CATEGORIES.expense.map(c => c.name);

  /** 关键词映射表：独立常量，方便扩展（智能解析默认按支出匹配） */
  const CATEGORY_KEYWORDS = {
    '餐饮': ['早餐', '早饭', '午餐', '午饭', '中餐', '晚餐', '晚饭', '夜宵', '宵夜', '外卖', '餐厅', '饭店', '咖啡', '奶茶', '饮料', '茶饮', '零食', '面包', '蛋糕', '火锅', '烧烤', '米粉', '面条', '拉面', '便当', '吃饭', '聚餐', '水果', '买菜', '食材', '食堂', '汉堡', '寿司', '甜品'],
    '交通': ['捷运', '地铁', '轻轨', '公交', '公交车', '巴士', '打车', '出租车', '的士', '滴滴', '高铁', '动车', '火车', '机票', '飞机', '油费', '加油', '停车', '过路费', '车费', '通勤', '共享单车', '单车', 'uber', 'taxi', '车票'],
    '购物': ['购物', '淘宝', '京东', '拼多多', '网购', '快递', '礼物', '首饰', '家具', '家电', '化妆品', '护肤'],
    '服饰': ['买衣服', '衣服', '裤子', '鞋子', '裙子', '外套', '内衣', '袜子', '服装', '服饰'],
    '日用': ['日用品', '纸巾', '洗发水', '牙膏', '洗衣液', '清洁', '垃圾袋', '毛巾', '家居'],
    '数码': ['数码', '手机', '电脑', '耳机', '平板', '充电器', '键盘', '鼠标', '相机', '内存卡'],
    '居住': ['房租', '租金', '水电', '物业', '燃气', '宽带', '电费', '水费'],
    '医疗': ['医院', '看病', '挂号', '体检', '药品', '买药', '牙科', '疫苗'],
    '教育': ['学费', '培训', '课程', '买书', '图书', '书店', '文具', '考试'],
    '娱乐': ['电影', '观影', '游戏', '演唱会', 'KTV', '唱歌', '密室', '旅游', '旅行', '门票', '景区', '视频会员', '健身', '运动', '酒吧', '桌游', '话剧', '展览', '游乐场'],
    '其他': []
  };

  /* ---------------- 通用工具 ---------------- */
  const pad = n => String(n).padStart(2, '0');

  function fmtDate(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function todayStr() { return fmtDate(new Date()); }
  function nowTime() { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }

  function isValidDate(s) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, mo - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
    return fmtDate(dt);
  }
  function isValidTime(s) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s == null ? '' : s));
  }
  function shiftDate(base, days) {
    const d = isValidDate(base) ? parseDate(base) : new Date();
    d.setDate(d.getDate() + days);
    return fmtDate(d);
  }
  function parseDate(s) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s == null ? '' : s).trim());
    if (!m) return new Date();
    return new Date(+m[1], +m[2] - 1, +m[3]);
  }
  function makeId() {
    try {
      if (root.crypto && typeof root.crypto.randomUUID === 'function') return root.crypto.randomUUID();
    } catch (_) { /* 非安全上下文下降级 */ }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  /* ---------------- 金额：字符串 → 整数分（不使用 parseFloat） ---------------- */
  function toCents(value) {
    const s = String(value == null ? '' : value).replace(/[,，]/g, '').replace(/[¥￥]/g, '').trim();
    const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
    if (!m || (!m[1] && !m[2])) return null;
    const intPart = parseInt(m[1] || '0', 10);
    if (!Number.isSafeInteger(intPart)) return null;
    const frac = (m[2] || '').padEnd(2, '0').slice(0, 2);
    const cents = intPart * 100 + parseInt(frac, 10);
    return Number.isSafeInteger(cents) ? cents : null;
  }
  function centsToYuan(cents) {
    const n = Math.max(0, Math.round(Number(cents) || 0));
    return `${Math.floor(n / 100)}.${pad(n % 100)}`;
  }
  function fmtMoney(cents) {
    const s = centsToYuan(cents);
    const parts = s.split('.');
    return parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + parts[1];
  }

  /**
   * 计算器单步运算：输入/输出均为整数分，避免浮点误差。
   * 乘法：(a/100)*(b/100) 元 → a*b/100 分；除法：(a/b)*100 分。
   */
  function calcOp(a, op, b) {
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) return null;
    let r;
    switch (op) {
      case '+': r = a + b; break;
      case '-': r = a - b; break;
      case '×': r = Math.round(a * b / 100); break;
      case '÷': if (b === 0) return null; r = Math.round(a / b * 100); break;
      default: return null;
    }
    return Number.isSafeInteger(r) && r >= 0 ? r : null;
  }

  /* ---------------- 周期范围 ---------------- */
  /** mode: week | month | year | custom；offset 用于上一/下一周期 */
  function periodRange(mode, offset, baseDate, customStart, customEnd) {
    const base = parseDate(isValidDate(baseDate) || todayStr());
    if (mode === 'week') {
      const mondayOffset = (base.getDay() + 6) % 7;
      const s = new Date(base.getFullYear(), base.getMonth(), base.getDate() - mondayOffset + offset * 7);
      const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6);
      return { start: fmtDate(s), end: fmtDate(e), label: `${s.getMonth() + 1}月${s.getDate()}日 - ${e.getMonth() + 1}月${e.getDate()}日` };
    }
    if (mode === 'month') {
      const s = new Date(base.getFullYear(), base.getMonth() + offset, 1);
      const e = new Date(s.getFullYear(), s.getMonth() + 1, 0);
      return { start: fmtDate(s), end: fmtDate(e), label: `${s.getFullYear()}年${s.getMonth() + 1}月` };
    }
    if (mode === 'year') {
      const y = base.getFullYear() + offset;
      return { start: `${y}-01-01`, end: `${y}-12-31`, label: `${y}年` };
    }
    const rawS = isValidDate(customStart) || todayStr();
    const rawE = isValidDate(customEnd) || rawS;
    const s = rawS <= rawE ? rawS : rawE;
    const e = rawS <= rawE ? rawE : rawS;
    return { start: s, end: e, label: `${s.slice(5).replace('-', '/')} - ${e.slice(5).replace('-', '/')}` };
  }
  function inRange(date, range) {
    return String(date) >= range.start && String(date) <= range.end;
  }

  /* ---------------- 类别维护 ---------------- */
  function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
  }
  function normalizeCategories(input) {
    const out = cloneDefaults();
    if (!input || typeof input !== 'object') return out;
    TYPE_LIST.forEach(t => {
      if (!Array.isArray(input[t])) return;
      const seen = Object.create(null);
      const list = [];
      input[t].forEach(c => {
        if (!c || typeof c.name !== 'string') return;
        const name = c.name.trim().slice(0, 8);
        if (!name || seen[name]) return;
        seen[name] = 1;
        list.push({
          name,
          color: /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : PALETTE[list.length % PALETTE.length],
          icon: typeof c.icon === 'string' && c.icon ? c.icon.slice(0, 4) : ICON_POOL[list.length % ICON_POOL.length]
        });
      });
      if (list.length) out[t] = list.slice(0, 40);
    });
    TYPE_LIST.forEach(t => {
      if (!out[t].some(c => c.name === '其他')) out[t].push({ name: '其他', color: '#64748b', icon: '📌' });
    });
    return out;
  }
  function findCategory(categories, type, name) {
    const list = (categories && categories[type]) || DEFAULT_CATEGORIES[type] || [];
    return list.find(c => c.name === name) || { name: name || '其他', color: '#64748b', icon: '📌' };
  }
  function newCategory(type, name, categories) {
    const list = (categories && categories[type]) || [];
    return {
      name: String(name).trim().slice(0, 8),
      color: PALETTE[list.length % PALETTE.length],
      icon: ICON_POOL[list.length % ICON_POOL.length]
    };
  }

  /* ---------------- 关键词分类 ---------------- */
  function guessCategory(note) {
    const text = String(note == null ? '' : note).toLowerCase();
    let best = '其他', bestLen = 0;
    for (const cat of CATEGORY_LIST) {
      const words = CATEGORY_KEYWORDS[cat] || [];
      for (let i = 0; i < words.length; i++) {
        const w = words[i].toLowerCase();
        if (text.indexOf(w) !== -1 && w.length > bestLen) { best = cat; bestLen = w.length; }
      }
    }
    return best;
  }

  /* ---------------- 一句话解析（默认支出） ---------------- */
  const REL_WORDS = {
    '大前天': -3, '前天': -2, '前日': -2, '昨天': -1, '昨日': -1,
    '今天': 0, '今日': 0, '当日': 0
  };
  const REL_RE = new RegExp('(' + Object.keys(REL_WORDS).sort((a, b) => b.length - a.length).join('|') + ')');
  const AMOUNT_RE = /(?:[¥￥]\s*)?(\d{1,7}(?:\.\d{1,2})?)\s*(?:元|块钱|块)?/g;

  function cleanNote(s) {
    return String(s == null ? '' : s)
      .replace(/[，、]/g, ' ')
      .replace(/^[和与及以及\s]+/, '')
      .replace(/花了|消费|支出|共计|合计|总共|一共|付了|支付/g, ' ')
      .replace(/[。：:；;！!？?\-—_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseInput(raw) {
    let text = String(raw == null ? '' : raw)
      .replace(/[\uFF10-\uFF19]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/\u3000/g, ' ')
      .trim();
    if (!text) return { ok: false, error: '先写点什么吧，例如「午餐 95」' };

    let date = todayStr();
    const rel = text.match(REL_RE);
    if (rel) {
      date = shiftDate(todayStr(), REL_WORDS[rel[1]]);
      text = text.replace(rel[0], ' ');
    } else {
      const md = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/.exec(text);
      if (md) {
        const now = new Date();
        let y = now.getFullYear();
        const candidate = isValidDate(`${y}-${md[1]}-${md[2]}`);
        if (candidate && (parseDate(candidate) - parseDate(todayStr())) / 86400000 > 180) y -= 1;
        date = isValidDate(`${y}-${md[1]}-${md[2]}`) || todayStr();
        text = text.replace(md[0], ' ');
      }
    }

    const amounts = [];
    let m;
    AMOUNT_RE.lastIndex = 0;
    while ((m = AMOUNT_RE.exec(text)) !== null) {
      const cents = toCents(m[1]);
      if (cents !== null && cents > 0 && cents <= 1000000000) {
        amounts.push({ cents, start: m.index, end: m.index + m[0].length });
      }
    }
    if (!amounts.length) return { ok: false, error: '没有识别到金额，试试「午餐 95」' };

    const tail = cleanNote(text.slice(amounts[amounts.length - 1].end));
    const items = [];
    let prevEnd = 0;
    amounts.forEach((a, idx) => {
      let note = cleanNote(text.slice(prevEnd, a.start));
      prevEnd = a.end;
      if (!note && idx === 0) note = tail;
      if (!note) note = '未命名';
      items.push({
        amountCents: a.cents, type: 'expense', category: guessCategory(note),
        note: note.slice(0, 40), date, time: nowTime()
      });
    });
    return { ok: true, items };
  }

  /* ---------------- 记录标准化 ---------------- */
  function normalizeRecord(r) {
    const type = TYPE_LIST.indexOf(r.type) !== -1 ? r.type : 'expense';
    return {
      id: typeof r.id === 'string' && r.id ? r.id : makeId(),
      amountCents: r.amountCents,
      type,
      category: typeof r.category === 'string' && r.category ? r.category.slice(0, 8) : '其他',
      note: String(r.note == null ? '' : r.note).slice(0, 80),
      date: isValidDate(r.date) || todayStr(),
      time: isValidTime(r.time) ? r.time : nowTime(),
      createdAt: typeof r.createdAt === 'string' && r.createdAt ? r.createdAt : new Date().toISOString()
    };
  }
  function makeRecord(f) { return normalizeRecord(f); }

  /* ---------------- CSV ---------------- */
  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function buildCSV(records) {
    const lines = ['日期,时间,类型,金额,分类,备注'];
    (records || []).forEach(r => {
      lines.push([r.date, r.time || '', (TYPE_META[r.type] || TYPE_META.expense).label,
        centsToYuan(r.amountCents), r.category, r.note].map(csvCell).join(','));
    });
    return '\uFEFF' + lines.join('\r\n');
  }
  function parseCSV(text) {
    const s = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    const rows = [];
    let row = [], cell = '', quoted = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (quoted) {
        if (c === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
        } else cell += c;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (c !== '\r') cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function parseType(s) {
    const v = String(s == null ? '' : s).trim().toLowerCase();
    if (v === 'income' || v === '收入') return 'income';
    if (v === 'transfer' || v === '转账') return 'transfer';
    return 'expense';
  }

  function recordsFromCSV(text) {
    const rows = parseCSV(text);
    if (!rows.length) return { ok: false, error: 'CSV 文件为空' };
    const head = rows[0].map(x => String(x).trim());
    const iDate = head.findIndex(h => /日期/.test(h));
    const iTime = head.findIndex(h => /时间/.test(h));
    const iType = head.findIndex(h => /类型/.test(h));
    const iAmt = head.findIndex(h => /金额/.test(h));
    const iCat = head.findIndex(h => /分类/.test(h));
    const iNote = head.findIndex(h => /备注|说明/.test(h));
    if (iAmt < 0) return { ok: false, error: 'CSV 缺少「金额」列' };
    const items = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row.some(c => String(c).trim())) continue;
      const cents = toCents(row[iAmt]);
      if (cents === null || cents <= 0) continue;
      const rawDate = String(row[iDate] == null ? '' : row[iDate]).replace(/\//g, '-').trim();
      let category = String(row[iCat] == null ? '' : row[iCat]).trim();
      if (!category) category = '其他';
      items.push(makeRecord({
        amountCents: cents,
        type: parseType(row[iType]),
        date: isValidDate(rawDate) || todayStr(),
        time: row[iTime] || '',
        category,
        note: String(row[iNote] == null ? '' : row[iNote]).trim()
      }));
    }
    return { ok: true, items };
  }

  function recordsFromJSON(text) {
    let data;
    try { data = JSON.parse(String(text == null ? '' : text)); }
    catch (_) { return { ok: false, error: 'JSON 格式不正确' }; }
    const arr = Array.isArray(data) ? data : (data && Array.isArray(data.records) ? data.records : null);
    if (!arr) return { ok: false, error: 'JSON 中未找到账目数组' };
    const items = [];
    for (const r of arr) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) continue;
      let cents = Number.isInteger(r.amountCents) ? r.amountCents : toCents(r.amount != null ? r.amount : r.money);
      if (cents === null || !Number.isSafeInteger(cents) || cents <= 0) continue;
      items.push(makeRecord({
        id: typeof r.id === 'string' && r.id ? r.id : '',
        amountCents: cents,
        type: r.type,
        category: r.category,
        note: r.note,
        date: r.date,
        time: r.time,
        createdAt: r.createdAt
      }));
    }
    return { ok: true, items };
  }

  /* ---------------- 存钱罐 ---------------- */
  /** 可选形象，key 持久化、emoji 展示，新增只需往这里加一项 */
  const PIGGY_ICONS = [
    { key: 'pig', emoji: '🐷', label: '小猪' },
    { key: 'piggy', emoji: '🐖', label: '肥猪' },
    { key: 'merit', emoji: '🙏', label: '功德箱' },
    { key: 'bank', emoji: '🏦', label: '小银行' },
    { key: 'bag', emoji: '💰', label: '钱袋' },
    { key: 'coin', emoji: '🪙', label: '金币' },
    { key: 'gift', emoji: '🎁', label: '礼盒' },
    { key: 'plant', emoji: '🌱', label: '成长' }
  ];
  function piggyIcon(key) {
    return PIGGY_ICONS.find(i => i.key === key) || PIGGY_ICONS[0];
  }

  function normalizePiggyLog(g) {
    if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
    const kind = g.kind === 'withdraw' ? 'withdraw' : 'deposit';
    let cents = Number.isSafeInteger(g.amountCents) ? g.amountCents : toCents(g.amount);
    if (cents === null || cents <= 0) return null;
    return {
      id: typeof g.id === 'string' && g.id ? g.id : makeId(),
      kind,
      amountCents: cents,
      date: isValidDate(g.date) || todayStr(),
      time: isValidTime(g.time) ? g.time : nowTime(),
      note: String(g.note == null ? '' : g.note).slice(0, 60),
      createdAt: typeof g.createdAt === 'string' && g.createdAt ? g.createdAt : new Date().toISOString()
    };
  }

  /** 规范化存钱罐；当前金额与笔数始终由流水重算，避免不一致 */
  function normalizePiggy(p) {
    const src = p && typeof p === 'object' && !Array.isArray(p) ? p : {};
    const legacyTarget = toCents(src.target);
    const targetCents = Number.isSafeInteger(src.targetCents) && src.targetCents > 0 ? src.targetCents
      : (legacyTarget !== null && legacyTarget > 0 ? legacyTarget : 100000);
    const logs = Array.isArray(src.logs) ? src.logs.map(normalizePiggyLog).filter(Boolean) : [];
    let currentCents = logs.reduce((sum, g) =>
      sum + (g.kind === 'deposit' ? g.amountCents : -g.amountCents), 0);
    if (!Number.isSafeInteger(currentCents) || currentCents < 0) currentCents = 0;
    return {
      id: typeof src.id === 'string' && src.id ? src.id : makeId(),
      name: String(src.name == null ? '' : src.name).trim().slice(0, 12) || '我的存钱罐',
      icon: piggyIcon(src.icon).key,
      createdAt: typeof src.createdAt === 'string' && src.createdAt ? src.createdAt : new Date().toISOString(),
      createdDate: isValidDate(src.createdDate) || todayStr(),
      targetCents,
      currentCents,
      depositCount: logs.filter(g => g.kind === 'deposit').length,
      withdrawCount: logs.filter(g => g.kind === 'withdraw').length,
      archived: !!src.archived,
      archivedAt: typeof src.archivedAt === 'string' ? src.archivedAt : '',
      logs
    };
  }
  function makePiggy(fields) { return normalizePiggy(fields); }
  function piggyFull(p) { return !!(p && p.targetCents > 0 && p.currentCents >= p.targetCents); }
  function piggyProgress(p) {
    if (!p || !(p.targetCents > 0)) return 0;
    return Math.max(0, Math.min(100, Math.round(p.currentCents * 100 / p.targetCents)));
  }

  /**
   * 存钱 / 取钱：纯函数，返回新的存钱罐，绝不修改入参。
   * 取钱备注必填、金额不得超过当前金额；金额全程整数分。
   */
  function piggyApply(p, fields) {
    if (!p || typeof p !== 'object') return { ok: false, error: '存钱罐不存在' };
    const f = fields && typeof fields === 'object' ? fields : {};
    const kind = f.kind === 'withdraw' ? 'withdraw' : 'deposit';
    const cents = Number.isSafeInteger(f.amountCents) ? f.amountCents : toCents(f.amount);
    if (cents === null || cents <= 0) return { ok: false, error: '请输入大于 0 的金额' };
    const date = isValidDate(f.date) || todayStr();
    const time = isValidTime(f.time) ? f.time : nowTime();
    const note = String(f.note == null ? '' : f.note).trim().slice(0, 60);
    if (kind === 'withdraw' && !note) return { ok: false, error: '取钱必须填写备注' };
    if (kind === 'withdraw' && cents > p.currentCents) return { ok: false, error: '取出金额不能大于当前金额' };
    const log = normalizePiggyLog({
      kind, amountCents: cents, date, time, note: note || '存入', createdAt: new Date().toISOString()
    });
    const next = Object.assign({}, p, {
      currentCents: p.currentCents + (kind === 'deposit' ? cents : -cents),
      depositCount: p.depositCount + (kind === 'deposit' ? 1 : 0),
      withdrawCount: p.withdrawCount + (kind === 'withdraw' ? 1 : 0),
      logs: p.logs.concat([log])
    });
    return { ok: true, bank: next, log, full: piggyFull(next) };
  }

  /**
   * 编辑已有存取记录：可改类型/金额/日期时间/备注。
   * 重算当前金额与笔数；取钱备注必填，且修改后余额不得为负。
   */
  function piggyEditLog(p, logId, fields) {
    if (!p || !Array.isArray(p.logs)) return { ok: false, error: '存钱罐不存在' };
    const idx = p.logs.findIndex(g => g.id === logId);
    if (idx < 0) return { ok: false, error: '记录不存在' };
    const f = fields && typeof fields === 'object' ? fields : {};
    const kind = f.kind === 'withdraw' ? 'withdraw' : 'deposit';
    const cents = Number.isSafeInteger(f.amountCents) ? f.amountCents : toCents(f.amount);
    if (cents === null || cents <= 0) return { ok: false, error: '请输入大于 0 的金额' };
    const note = String(f.note == null ? '' : f.note).trim().slice(0, 60);
    if (kind === 'withdraw' && !note) return { ok: false, error: '取钱必须填写备注' };
    let others = 0;
    p.logs.forEach((g, i) => {
      if (i !== idx) others += g.kind === 'deposit' ? g.amountCents : -g.amountCents;
    });
    const total = others + (kind === 'deposit' ? cents : -cents);
    if (!Number.isSafeInteger(total) || total < 0) {
      return { ok: false, error: '修改后取出金额会超过当前可用金额' };
    }
    const updated = normalizePiggyLog({
      id: p.logs[idx].id, kind, amountCents: cents,
      date: f.date, time: f.time, note: note || '存入', createdAt: p.logs[idx].createdAt
    });
    const logs = p.logs.slice();
    logs[idx] = updated;
    const bank = normalizePiggy(Object.assign({}, p, { logs }));
    return { ok: true, bank, log: updated, full: piggyFull(bank) };
  }

  const API = {
    TYPE_LIST, TYPE_META, DEFAULT_CATEGORIES, CATEGORY_META, CATEGORY_LIST,
    CATEGORY_KEYWORDS, PALETTE, ICON_POOL, CATEGORY_ICONS,
    pad, fmtDate, todayStr, nowTime, isValidDate, isValidTime, parseDate, shiftDate, makeId,
    toCents, centsToYuan, fmtMoney, calcOp, periodRange, inRange,
    cloneDefaults, normalizeCategories, findCategory, newCategory, guessCategory,
    parseInput, normalizeRecord, makeRecord,
    csvCell, buildCSV, parseCSV, recordsFromCSV, recordsFromJSON,
    PIGGY_ICONS, piggyIcon, normalizePiggyLog, normalizePiggy, makePiggy,
    piggyFull, piggyProgress, piggyApply, piggyEditLog
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.PBLogic = API;
})(typeof window !== 'undefined' ? window : globalThis);
