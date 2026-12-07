/* ==========================================================================
 * storage.js — 统一的本地存储模块
 * 账目写入只走 saveRecords()；类别配置走独立的 saveCategories()。
 * 所有读取均 try/catch 兜底，绝不让页面白屏。
 * ========================================================================== */
(function (root) {
  'use strict';

  const KEY = 'pocketbook_records';
  const CAT_KEY = 'pocketbook_categories';
  const PIG_KEY = 'pocketbook_piggybanks';
  const SOUND_KEY = 'pocketbook_sound';
  const MAX_RECORDS = 3000;
  const MAX_PIGGIES = 200;
  const NEAR_QUOTA_BYTES = 3.5 * 1024 * 1024;
  let hadCorruption = false;
  let piggyCorruption = false;

  function ls() {
    return root.localStorage; // 延迟取值，避免隐私模式直接访问即抛错
  }
  function byteSize(str) {
    try { return new TextEncoder().encode(str).length; }
    catch (_) { return String(str).length; }
  }

  function isValid(r) {
    return !!r && typeof r === 'object' && !Array.isArray(r)
      && typeof r.id === 'string' && r.id.length > 0
      && Number.isInteger(r.amountCents) && r.amountCents > 0
      && typeof r.category === 'string'
      && typeof r.note === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(String(r.date || ''))
      && typeof r.createdAt === 'string';
  }

  function readRecords() {
    hadCorruption = false;
    try {
      const store = ls();
      const raw = store && store.getItem(KEY);
      if (raw === null || raw === undefined || raw === '') return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('records is not an array');
      const normalize = root.PBLogic && root.PBLogic.normalizeRecord;
      return parsed.filter(isValid).map(r => normalize ? normalize(r) : r);
    } catch (_) {
      hadCorruption = true;
      return [];
    }
  }

  function needsBackup(list) {
    const arr = Array.isArray(list) ? list : [];
    if (arr.length > MAX_RECORDS) return true;
    try { return byteSize(JSON.stringify(arr)) >= NEAR_QUOTA_BYTES; }
    catch (_) { return false; }
  }

  /** 账目唯一写入口 */
  function saveRecords(records) {
    const list = Array.isArray(records) ? records : [];
    let json = '';
    try { json = JSON.stringify(list); }
    catch (_) { return { ok: false, warning: true, error: new Error('数据无法序列化') }; }
    const warning = list.length > MAX_RECORDS || byteSize(json) >= NEAR_QUOTA_BYTES;
    try {
      const store = ls();
      if (!store) throw new Error('localStorage unavailable');
      store.setItem(KEY, json);
      return { ok: true, warning, count: list.length, bytes: byteSize(json) };
    } catch (e) {
      return { ok: false, warning, count: list.length, bytes: byteSize(json), error: e };
    }
  }

  /** 类别配置读写（与账目分离，避免污染账目数组） */
  function readCategories() {
    const normalize = root.PBLogic && root.PBLogic.normalizeCategories;
    const fallback = () => normalize ? normalize(null) : null;
    try {
      const store = ls();
      const raw = store && store.getItem(CAT_KEY);
      if (!raw) return fallback();
      const parsed = JSON.parse(raw);
      return normalize ? normalize(parsed) : parsed;
    } catch (_) {
      return fallback();
    }
  }
  function saveCategories(categories) {
    try {
      const store = ls();
      if (!store) throw new Error('localStorage unavailable');
      store.setItem(CAT_KEY, JSON.stringify(categories));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e };
    }
  }

  /* ---------------- 存钱罐持久化 ---------------- */
  function readPiggybanks() {
    piggyCorruption = false;
    try {
      const store = ls();
      const raw = store && store.getItem(PIG_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('piggybanks is not an array');
      const normalize = root.PBLogic && root.PBLogic.normalizePiggy;
      return parsed
        .filter(p => p && typeof p === 'object' && !Array.isArray(p) && typeof p.name === 'string')
        .map(p => normalize ? normalize(p) : p);
    } catch (_) {
      piggyCorruption = true;
      return [];
    }
  }

  /** 存钱罐唯一写入口 */
  function savePiggybanks(list) {
    const arr = Array.isArray(list) ? list : [];
    let json;
    try { json = JSON.stringify(arr); }
    catch (_) { return { ok: false, warning: true, error: new Error('数据无法序列化') }; }
    const warning = arr.length > MAX_PIGGIES || byteSize(json) >= NEAR_QUOTA_BYTES;
    try {
      const store = ls();
      if (!store) throw new Error('localStorage unavailable');
      store.setItem(PIG_KEY, json);
      return { ok: true, warning, count: arr.length, bytes: byteSize(json) };
    } catch (e) {
      return { ok: false, warning, count: arr.length, bytes: byteSize(json), error: e };
    }
  }

  function readSound() {
    try { return (ls() && ls().getItem(SOUND_KEY)) !== 'off'; }
    catch (_) { return true; }
  }
  function saveSound(on) {
    try {
      const store = ls();
      if (!store) throw new Error('localStorage unavailable');
      store.setItem(SOUND_KEY, on ? 'on' : 'off');
      return { ok: true };
    } catch (e) { return { ok: false, error: e }; }
  }

  function consumeCorruption(kind) {
    if (kind === 'piggy') {
      const v = piggyCorruption;
      piggyCorruption = false;
      return v;
    }
    const v = hadCorruption;
    hadCorruption = false;
    return v;
  }

  const API = {
    KEY, CAT_KEY, PIG_KEY, SOUND_KEY, MAX_RECORDS, MAX_PIGGIES, NEAR_QUOTA_BYTES,
    readRecords, saveRecords, readCategories, saveCategories,
    readPiggybanks, savePiggybanks, readSound, saveSound,
    needsBackup, consumeCorruption, isValid
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.PBStorage = API;
})(typeof window !== 'undefined' ? window : globalThis);
