// =============================================================================
// js/cloud.js — Google 試算表雲端同步、Firebase 備援、專案庫與本機檔案檢視器
// =============================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import { getAuth, signInAnonymously, signInWithCustomToken } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore, doc, setDoc, deleteDoc, onSnapshot, collection } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

import {
  appId, LS_KEYS, GAS_SCRIPT_SOURCE, ctx,
  lsGet, lsSet, lsRemove, clone, fmt, fmtDec, escapeHtml,
  showToast, markDirty, updateHeaderStatusBar, syncItemsWithConfig, createBlankState,
} from './state.js';
import { calculateTotals, downloadCSV } from './calc.js';

export function persistLocalCache() {
  lsSet(LS_KEYS.projects, JSON.stringify(ctx.savedProjects));
  lsSet(LS_KEYS.config, JSON.stringify(ctx.appConfig));
}

export function loadLocalCache() {
  try {
    const rawCfg = lsGet(LS_KEYS.config);
    if (rawCfg) {
      const parsedCfg = JSON.parse(rawCfg);
      if (parsedCfg && parsedCfg.rules && Array.isArray(parsedCfg.catalog)) {
        ctx.appConfig = parsedCfg;
        syncItemsWithConfig();
      }
    }
  } catch { /* ignore */ }
  try {
    const rawProj = lsGet(LS_KEYS.projects);
    if (rawProj) {
      const parsedProj = JSON.parse(rawProj);
      if (Array.isArray(parsedProj)) {
        ctx.savedProjects = parsedProj;
        updateProjectCountBadges();
      }
    }
  } catch { /* ignore */ }
}

export function showPasscodeLockModal(showError = false) {
  const m = document.getElementById('modal-passcode-lock');
  const errEl = document.getElementById('passcode-error-msg');
  const inp = document.getElementById('input-team-passcode');
  if (errEl) errEl.classList.toggle('hidden', !showError);
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
  if (inp) setTimeout(() => inp.focus(), 50);
}

export function hidePasscodeLockModal() {
  const m = document.getElementById('modal-passcode-lock');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

export async function submitTeamPasscode() {
  const inp = document.getElementById('input-team-passcode');
  const btn = document.getElementById('btn-submit-passcode');
  const errEl = document.getElementById('passcode-error-msg');
  const code = (inp?.value || '').trim();
  if (!code) {
    if (errEl) { errEl.textContent = '請輸入通關密碼'; errEl.classList.remove('hidden'); }
    return;
  }
  if (btn) { btn.disabled = true; btn.textContent = '驗證中...'; }
  if (errEl) errEl.classList.add('hidden');
  try {
    lsSet(LS_KEYS.passcode, code);
    const data = await gasGetAll(ctx.gasWebAppUrl);
    if (data && data.authRequired) {
      lsRemove(LS_KEYS.passcode);
      if (errEl) { errEl.textContent = '密碼錯誤，請重新輸入'; errEl.classList.remove('hidden'); }
      if (inp) { inp.value = ''; inp.focus(); }
      return;
    }
    hidePasscodeLockModal();
    await syncFromGoogleSheet(false);
    showToast('🔓 驗證成功，歡迎進入 WeMo 企業租車報價平台！', 'success');
  } catch (err) {
    console.warn('Passcode verify error:', err);
    if (errEl) { errEl.textContent = '連線驗證失敗，請稍後再試'; errEl.classList.remove('hidden'); }
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '🔓 解鎖進入平台'; }
  }
}

export async function gasGetAll(targetUrl) {
  const url = targetUrl || ctx.gasWebAppUrl;
  if (!url) throw new Error('尚未設定網址');
  const sep = url.includes('?') ? '&' : '?';
  const passcode = encodeURIComponent((lsGet(LS_KEYS.passcode) || '').trim());
  const resp = await fetch(`${url}${sep}action=getAll&passcode=${passcode}&t=${Date.now()}`, { method: 'GET', redirect: 'follow' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  if (!data || !data.ok) throw new Error(data?.error || '回應格式異常');
  return data;
}

export async function gasPost(action, payload) {
  if (!ctx.gasWebAppUrl) return null;
  const passcode = (lsGet(LS_KEYS.passcode) || '').trim();
  const resp = await fetch(ctx.gasWebAppUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, passcode, ...payload }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  if (data && data.authRequired) {
    showPasscodeLockModal(false);
    throw new Error('需要團隊通關密碼');
  }
  if (!data || !data.ok) throw new Error(data?.error || '寫入失敗');
  ctx.lastSyncTime = new Date();
  updateCloudModalStatus();
  return data;
}

export async function saveConfig() {
  ctx.appConfig.updatedAt = new Date().toISOString();
  persistLocalCache();
  if (ctx.isGasConnected && ctx.gasWebAppUrl) {
    try {
      await gasPost('saveSettings', { settings: ctx.appConfig });
    } catch (e) {
      console.error('Failed to sync settings to Google Sheet:', e);
    }
    return;
  }
  if (ctx.isCloudConnected && ctx.db && ctx.currentUser) {
    try {
      const settingsDoc = doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_settings', 'global');
      await setDoc(settingsDoc, ctx.appConfig);
    } catch (e) {
      console.error('Failed to sync settings to cloud:', e);
    }
  }
}

export function updateSyncBadge(text, mode = 'local') {
  const el = document.getElementById('header-sync-mode');
  if (!el) return;
  el.textContent = text;
  const styles = {
    connected: 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 transition cursor-pointer',
    loading: 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200 transition cursor-pointer',
    error: 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition cursor-pointer',
    local: 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 text-slate-600 hover:bg-sky-50 hover:text-sky-700 transition cursor-pointer',
  };
  el.className = styles[mode] || styles.local;
}

export function updateCloudModalStatus() {
  const pill = document.getElementById('cloud-status-pill');
  const lastEl = document.getElementById('cloud-last-sync');
  if (pill) {
    if (ctx.isGasConnected) {
      pill.textContent = '已連線 Google 試算表';
      pill.className = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-100 text-emerald-800';
    } else if (ctx.gasWebAppUrl) {
      pill.textContent = '連線異常';
      pill.className = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-rose-100 text-rose-700';
    } else {
      pill.textContent = '未連線';
      pill.className = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-slate-200 text-slate-700';
    }
  }
  if (lastEl) {
    lastEl.textContent = ctx.lastSyncTime
      ? `最後同步：${ctx.lastSyncTime.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
      : '';
  }
}

export async function syncFromGoogleSheet(showNotify = false) {
  if (!ctx.gasWebAppUrl) {
    if (showNotify) showToast('請先輸入 Google Apps Script 網址', 'warning');
    return false;
  }
  try {
    updateSyncBadge('☁️ 同步中...', 'loading');
    const data = await gasGetAll(ctx.gasWebAppUrl);
    if (data && data.authRequired) {
      updateSyncBadge('🔒 請輸入通關密碼', 'local');
      showPasscodeLockModal(false);
      return false;
    }
    hidePasscodeLockModal();
    ctx.isGasConnected = true;
    ctx.isGasAiEnabled = Boolean(data.aiEnabled);
    ctx.lastSyncTime = new Date();
    if (Array.isArray(data.projects)) {
      ctx.savedProjects = data.projects;
      updateProjectCountBadges();
    }
    if (data.settings && data.settings.rules && Array.isArray(data.settings.catalog)) {
      ctx.appConfig = data.settings;
      syncItemsWithConfig();
    }
    persistLocalCache();
    updateSyncBadge('☁️ Google 試算表已連線', 'connected');
    updateCloudModalStatus();
    ctx.updateAiRouteBadge();
    ctx.renderAll();
    const modal = document.getElementById('modal-projects');
    if (modal && !modal.classList.contains('hidden')) renderProjectLibrary();
    if (showNotify) showToast(`同步完成！共載入 ${ctx.savedProjects.length} 筆專案`, 'success');
    return true;
  } catch (err) {
    console.warn('Google Sheet sync fallback:', err);
    ctx.isGasConnected = false;
    ctx.isGasAiEnabled = false;
    updateSyncBadge('⚠️ 試算表連線失敗', 'error');
    updateCloudModalStatus();
    ctx.updateAiRouteBadge();
    if (showNotify) showToast('連線失敗：請確認網址結尾為 /exec 且權限設為「所有人」', 'error');
    return false;
  }
}

export async function initCloudStorage() {
  loadLocalCache();
  ctx.renderAll();

  if (ctx.gasWebAppUrl) {
    await syncFromGoogleSheet(false);
    return;
  }

  try {
    if (typeof __firebase_config === 'undefined' || !__firebase_config) {
      updateSyncBadge('💾 本機暫存（點此連試算表）', 'local');
      return;
    }
    const firebaseConfig = typeof __firebase_config === 'string' ? JSON.parse(__firebase_config) : __firebase_config;
    const app = initializeApp(firebaseConfig);
    ctx.db = getFirestore(app);
    ctx.auth = getAuth(app);

    if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
      const cred = await signInWithCustomToken(ctx.auth, __initial_auth_token);
      ctx.currentUser = cred.user;
    } else {
      const cred = await signInAnonymously(ctx.auth);
      ctx.currentUser = cred.user;
    }

    if (!ctx.currentUser) return;
    ctx.isCloudConnected = true;
    updateSyncBadge('☁️ 雲端即時同步', 'connected');

    const projectsCol = collection(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects');
    onSnapshot(projectsCol, (snapshot) => {
      const list = [];
      snapshot.forEach(d => list.push({ id: d.id, ...d.data() }));
      list.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
      ctx.savedProjects = list;
      persistLocalCache();
      updateProjectCountBadges();
      const modal = document.getElementById('modal-projects');
      if (modal && !modal.classList.contains('hidden')) renderProjectLibrary();
    }, (err) => console.error('Firestore projects listener error:', err));

    const settingsDoc = doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_settings', 'global');
    onSnapshot(settingsDoc, (snap) => {
      if (snap.exists()) {
        const data = snap.data();
        if (data && data.rules && Array.isArray(data.catalog)) {
          ctx.appConfig = data;
          persistLocalCache();
          syncItemsWithConfig();
          ctx.renderAll();
        }
      }
    }, (err) => console.error('Firestore settings listener error:', err));
  } catch (err) {
    console.warn('Cloud init fallback:', err);
    updateSyncBadge('💾 本機暫存（點此連試算表）', 'local');
  }
}

export function openCloudSyncModal() {
  const input = document.getElementById('input-gas-url');
  const preview = document.getElementById('gas-script-preview');
  if (input) input.value = ctx.gasWebAppUrl || '';
  if (preview) preview.value = GAS_SCRIPT_SOURCE;
  updateCloudModalStatus();
  const m = document.getElementById('modal-cloud-sync');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}

export function closeCloudSyncModal() {
  const m = document.getElementById('modal-cloud-sync');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

export async function saveAndTestGasUrl() {
  const input = document.getElementById('input-gas-url');
  const url = (input?.value || '').trim();
  if (!url || !url.startsWith('https://script.google.com/')) {
    showToast('請貼入有效的 Google Apps Script 網址（https://script.google.com/.../exec）', 'warning');
    return;
  }
  const btn = document.getElementById('btn-test-gas');
  if (btn) { btn.disabled = true; btn.textContent = '連線測試中...'; }
  ctx.gasWebAppUrl = url;
  lsSet(LS_KEYS.gasUrl, url);
  const ok = await syncFromGoogleSheet(true);
  if (btn) { btn.disabled = false; btn.textContent = '🔗 測試並連線'; }
  if (!ok) lsRemove(LS_KEYS.gasUrl);
}

export function disconnectGasUrl() {
  ctx.gasWebAppUrl = '';
  ctx.isGasConnected = false;
  lsRemove(LS_KEYS.gasUrl);
  const input = document.getElementById('input-gas-url');
  if (input) input.value = '';
  updateSyncBadge(ctx.isCloudConnected ? '☁️ 雲端即時同步' : '💾 本機暫存（點此連試算表）', ctx.isCloudConnected ? 'connected' : 'local');
  updateCloudModalStatus();
  showToast('已中斷 Google 試算表連線', 'info');
}

export function copyGasScriptCode() {
  const preview = document.getElementById('gas-script-preview');
  if (!preview) return;
  preview.value = GAS_SCRIPT_SOURCE;
  preview.focus();
  preview.select();
  try {
    document.execCommand('copy');
    showToast('已複製 Google Apps Script 程式碼！', 'success');
  } catch {
    showToast('請手動按 Ctrl+C / Cmd+C 複製', 'info');
  }
}

// =============================================================================
// PROJECT LIBRARY
// =============================================================================
export function updateProjectCountBadges() {
  const count = ctx.savedProjects.length;
  const b1 = document.getElementById('project-count-badge');
  const b2 = document.getElementById('lib-total-badge');
  if (b1) b1.textContent = count;
  if (b2) b2.textContent = `${count} 筆專案`;
}

export async function saveCurrentProject(saveAsNew = false) {
  const state = ctx.state;
  const calc = calculateTotals();
  const isV2 = state.stage === 'v2';
  const now = new Date().toISOString();
  const projId = (!saveAsNew && state.id) ? state.id : `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (saveAsNew && state.id) state.projectName = `${state.projectName || '未命名專案'} (複本)`;

  const record = {
    id: projId,
    projectName: state.projectName || '未命名專案',
    clientName: state.clientName || '',
    status: state.status || '初估討論中',
    notes: state.notes || '',
    startDate: state.startDate || '',
    endDate: state.endDate || '',
    mode: state.mode,
    stage: state.stage,
    createdAt: (!saveAsNew && state.createdAt) ? state.createdAt : now,
    updatedAt: now,
    summary: {
      projectPrice: calc.projectPrice,
      projectPriceTaxed: calc.projectPriceTaxed,
      totalVehicles: calc.totalVehicles,
      totalDeposit: calc.totalDeposit,
      totalOwnInternalCost: calc.totalOwnInternalCost,
      totalExternalVendorCost: calc.totalExternalVendorCost,
      wemoInv: Math.round(calc.projectPrice),
      wemoMargin: Number(calc.wemoMargin.toFixed(1)),
      totalIntCost: calc.totalIntCost,
      v1IntCost: (isV2 && state.v1Snapshot) ? Math.round(Number(state.v1Snapshot.totalIntCost) || 0) : calc.totalIntCost,
      v1Margin: (isV2 && state.v1Snapshot) ? Number((Number(state.v1Snapshot.wemoMargin) || 0).toFixed(1)) : Number(calc.wemoMargin.toFixed(1)),
      v2IntCost: isV2 ? calc.totalIntCost : null,
      v2Margin: isV2 ? Number(calc.wemoMargin.toFixed(1)) : null,
      v2Finalized: Boolean(state.v2Finalized),
      v2ExceptionApproved: Boolean(state.v2ExceptionApproved),
      vendorQuoteCount: Array.isArray(state.vendorQuotes) ? state.vendorQuotes.length : 0,
    },
    stateSnapshot: clone({ ...state, id: projId, createdAt: (!saveAsNew && state.createdAt) ? state.createdAt : now, updatedAt: now }),
  };

  state.id = projId;
  state.createdAt = record.createdAt;
  state.updatedAt = now;
  ctx.isDirty = false;

  const idxLocal = ctx.savedProjects.findIndex(p => p.id === projId);
  if (idxLocal >= 0) ctx.savedProjects[idxLocal] = record;
  else ctx.savedProjects.unshift(record);
  ctx.savedProjects.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  persistLocalCache();
  updateProjectCountBadges();

  if (ctx.isGasConnected && ctx.gasWebAppUrl) {
    try {
      await gasPost('saveProject', { project: record });
      showToast(saveAsNew ? `已另存至試算表「${record.projectName}」` : `已同步儲存至試算表「${record.projectName}」`, 'success');
    } catch (err) {
      console.error('Save project to Google Sheet failed:', err);
      showToast('試算表同步失敗，已先保存在本機快取', 'warning');
    }
  } else if (ctx.isCloudConnected && ctx.db && ctx.currentUser) {
    try {
      const ref = doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects', projId);
      await setDoc(ref, record);
      showToast(saveAsNew ? `已另存新專案「${record.projectName}」` : `已儲存專案「${record.projectName}」`, 'success');
    } catch (err) {
      console.error('Save project failed:', err);
      showToast('雲端儲存失敗，已暫存於本機快取', 'warning');
    }
  } else {
    showToast(saveAsNew ? `已另存新專案「${record.projectName}」` : `已儲存專案「${record.projectName}」`, 'success');
  }
  ctx.renderAll();
}

export function openProjectLibrary() {
  renderProjectLibrary();
  const m = document.getElementById('modal-projects');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}

export function closeProjectLibrary() {
  const m = document.getElementById('modal-projects');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

function getProjectSchedule(p) {
  const start = String(p.startDate || p.stateSnapshot?.startDate || '').trim();
  const end = String(p.endDate || p.stateSnapshot?.endDate || '').trim();
  return { start, end };
}

function getProjectMetricsForReport(p) {
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  const isV2 = p.stage === 'v2';
  const priceUntaxed = Number(p.summary?.projectPrice || 0);
  const priceTaxed = (p.summary?.projectPriceTaxed !== undefined && p.summary?.projectPriceTaxed !== null)
    ? Number(p.summary.projectPriceTaxed)
    : Math.round(priceUntaxed * (1 + taxRate));
  const wemoInv = (p.summary?.wemoInv !== undefined && p.summary?.wemoInv !== null)
    ? Number(p.summary.wemoInv)
    : priceUntaxed;

  const v1Snap = p.stateSnapshot?.v1Snapshot || null;
  const estCost = isV2
    ? ((p.summary?.v1IntCost !== undefined && p.summary?.v1IntCost !== null)
        ? Number(p.summary.v1IntCost)
        : (v1Snap ? Number(v1Snap.totalIntCost || 0) : Number(p.summary?.totalIntCost || 0)))
    : Number(p.summary?.totalIntCost ?? p.summary?.v1IntCost ?? 0);
  const actualCost = isV2
    ? ((p.summary?.v2IntCost !== undefined && p.summary?.v2IntCost !== null) ? Number(p.summary.v2IntCost) : Number(p.summary?.totalIntCost || 0))
    : null;
  const adoptedCost = actualCost !== null ? actualCost : estCost;

  const estMargin = isV2
    ? ((p.summary?.v1Margin !== undefined && p.summary?.v1Margin !== null)
        ? Number(p.summary.v1Margin)
        : (v1Snap ? Number(v1Snap.wemoMargin || 0) : Number(p.summary?.wemoMargin || 0)))
    : Number(p.summary?.wemoMargin ?? p.summary?.v1Margin ?? 0);
  const actualMargin = isV2
    ? ((p.summary?.v2Margin !== undefined && p.summary?.v2Margin !== null) ? Number(p.summary.v2Margin) : Number(p.summary?.wemoMargin || 0))
    : null;
  const adoptedMargin = actualMargin !== null ? actualMargin : estMargin;
  const revBase = p.mode === 'agency' ? wemoInv : priceUntaxed;
  const grossProfit = Math.round(revBase - adoptedCost);

  return { isV2, priceUntaxed, priceTaxed, wemoInv, estCost, actualCost, adoptedCost, estMargin, actualMargin, adoptedMargin, revBase, grossProfit };
}

export function getFilteredProjects() {
  const q = (document.getElementById('lib-search')?.value || '').trim().toLowerCase();
  const fMode = document.getElementById('lib-filter-mode')?.value || 'all';
  const fStage = document.getElementById('lib-filter-stage')?.value || 'all';
  const fStart = (document.getElementById('lib-filter-start')?.value || '').trim();
  const fEnd = (document.getElementById('lib-filter-end')?.value || '').trim();

  return ctx.savedProjects.filter(p => {
    if (q && !(p.projectName || '').toLowerCase().includes(q) && !(p.clientName || '').toLowerCase().includes(q)) return false;
    if (fMode !== 'all' && p.mode !== fMode) return false;
    if (fStage !== 'all' && p.stage !== fStage) return false;
    if (fStart || fEnd) {
      const { start, end } = getProjectSchedule(p);
      const effStart = start || end;
      const effEnd = end || start;
      if (!effStart && !effEnd) return false;
      if (fStart && effEnd < fStart) return false;
      if (fEnd && effStart > fEnd) return false;
    }
    return true;
  });
}

export function clearProjectLibraryDateFilter() {
  const s = document.getElementById('lib-filter-start');
  const e = document.getElementById('lib-filter-end');
  if (s) s.value = '';
  if (e) e.value = '';
  renderProjectLibrary();
}

export function exportFilteredProjectsCSV() {
  const filtered = getFilteredProjects();
  if (filtered.length === 0) {
    showToast('目前篩選條件下沒有可匯出的專案', 'warning');
    return;
  }
  const fStart = (document.getElementById('lib-filter-start')?.value || '').trim();
  const fEnd = (document.getElementById('lib-filter-end')?.value || '').trim();
  const rangeLabel = (fStart || fEnd) ? `${fStart || '不限'}_${fEnd || '不限'}` : '全部區間';

  let sumTaxed = 0, sumUntaxed = 0, sumWemoInv = 0, sumCost = 0, sumGp = 0, sumRevBase = 0;

  const rows = [
    ['WeMo 企業租車區間報表', `篩選走期：${rangeLabel}`, `匯出時間：${new Date().toLocaleString('zh-TW')}`, `共 ${filtered.length} 筆專案`],
    [],
    [
      '專案名稱', '客戶 / 代理商', '模式', '階段',
      '走期開始', '走期結束',
      '專案價 (含稅)', '專案價 (未稅)', 'WeMo 實際開票 (未稅)',
      '預估成本 (含稅)', '預估成本 (未稅)', '實際成本 (含稅)', '實際成本 (未稅)', '採用成本 (未稅)',
      'WeMo 毛利', '預估毛利率 (V1)', '實際毛利率 (V2)', '目前毛利率',
      '最後更新', '備註'
    ],
  ];

  filtered.forEach(p => {
    const { start, end } = getProjectSchedule(p);
    const m = getProjectMetricsForReport(p);
    sumTaxed += m.priceTaxed;
    sumUntaxed += m.priceUntaxed;
    sumWemoInv += m.wemoInv;
    sumCost += m.adoptedCost;
    sumGp += m.grossProfit;
    sumRevBase += m.revBase;

    const isFinal = Boolean(p.summary?.v2Finalized ?? p.stateSnapshot?.v2Finalized);
    const stageStr = m.isV2 ? (isFinal ? 'V2 最終定案' : 'V2 報價蒐集中') : 'V1 初估';
    const updatedStr = p.updatedAt ? new Date(p.updatedAt).toLocaleString('zh-TW') : '';

    rows.push([
      p.projectName || '未命名專案',
      p.clientName || '',
      p.mode === 'long' ? '企業長租' : '活動短租',
      stageStr,
      start,
      end,
      m.priceTaxed,
      m.priceUntaxed,
      m.wemoInv,
      Math.round(m.estCost * (1 + ((Number(ctx.appConfig.rules.split.taxRate) || 5) / 100))),
      m.estCost,
      m.actualCost !== null ? Math.round(m.actualCost * (1 + ((Number(ctx.appConfig.rules.split.taxRate) || 5) / 100))) : '',
      m.actualCost !== null ? m.actualCost : '',
      m.adoptedCost,
      m.grossProfit,
      `${fmtDec(m.estMargin, 1)}%`,
      m.actualMargin !== null ? `${fmtDec(m.actualMargin, 1)}%` : '',
      `${fmtDec(m.adoptedMargin, 1)}%`,
      updatedStr,
      p.notes || '',
    ]);
  });

  const avgMargin = sumRevBase > 0 ? (sumGp / sumRevBase) * 100 : 0;
  rows.push([]);
  rows.push([
    `合計（共 ${filtered.length} 筆）`, '', '', '', '', '',
    sumTaxed, sumUntaxed, sumWemoInv,
    '', '', '', '', sumCost,
    sumGp, '', '', `${fmtDec(avgMargin, 1)}%`,
    '', ''
  ]);

  downloadCSV(`WeMo租車報表_${rangeLabel}_${new Date().toISOString().slice(0, 10)}.csv`, rows);
  showToast(`已匯出 ${filtered.length} 筆專案試算表報表 (CSV)！`, 'success');
}

export function renderProjectLibrary() {
  const filtered = getFilteredProjects();
  const sumEl = document.getElementById('lib-filter-summary');
  if (sumEl) {
    if (filtered.length > 0) {
      let totTaxed = 0, totGp = 0, totRevBase = 0, totBikes = 0;
      filtered.forEach(p => {
        const m = getProjectMetricsForReport(p);
        totTaxed += m.priceTaxed;
        totGp += m.grossProfit;
        totRevBase += m.revBase;
        totBikes += Number(p.summary?.totalVehicles || 0);
      });
      const avgM = totRevBase > 0 ? (totGp / totRevBase) * 100 : 0;
      sumEl.textContent = `符合 ${filtered.length} 筆 ｜ 區間佔車 ${fmt(totBikes)} 台 ｜ 含稅總額 $${fmt(totTaxed)} ｜ 總毛利 $${fmt(totGp)}（整體毛利率 ${fmtDec(avgM, 1)}%）`;
    } else {
      sumEl.textContent = '符合 0 筆';
    }
  }

  const tbody = document.getElementById('project-library-tbody');
  if (!tbody) return;
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-12 text-center text-slate-400">目前沒有符合條件的已存專案，請調整篩選條件或點擊右上角「💾 儲存專案」！</td></tr>`;
    return;
  }

  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  tbody.innerHTML = filtered.map(p => {
    const isCurrent = ctx.state.id === p.id;
    const isV2 = p.stage === 'v2';
    const isFinal = Boolean(p.summary?.v2Finalized ?? p.stateSnapshot?.v2Finalized);
    const vqCount = Number(p.summary?.vendorQuoteCount ?? (p.stateSnapshot?.vendorQuotes?.length || 0));
    const modeTag = p.mode === 'long'
      ? `<span class="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">企業長租</span>`
      : `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">活動短租</span>`;
    const stageTag = isV2
      ? (isFinal
          ? `<span class="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-300 font-semibold">✅ V2 最終定案</span>`
          : `<span class="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium">⏳ V2 蒐集中${vqCount > 0 ? ` (${vqCount}筆)` : ''}</span>`)
      : `<span class="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-medium">V1 初估</span>`;
    const updatedStr = p.updatedAt ? new Date(p.updatedAt).toLocaleString('zh-TW', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';

    const priceUntaxed = Number(p.summary?.projectPrice || 0);
    const priceTaxed = (p.summary?.projectPriceTaxed !== undefined && p.summary?.projectPriceTaxed !== null)
      ? Number(p.summary.projectPriceTaxed)
      : Math.round(priceUntaxed * (1 + taxRate));

    const v1Snap = p.stateSnapshot?.v1Snapshot || null;
    const estCost = isV2
      ? ((p.summary?.v1IntCost !== undefined && p.summary?.v1IntCost !== null)
          ? Number(p.summary.v1IntCost)
          : (v1Snap ? Number(v1Snap.totalIntCost || 0) : Number(p.summary?.totalIntCost || 0)))
      : Number(p.summary?.totalIntCost ?? p.summary?.v1IntCost ?? 0);
    const actualCost = isV2
      ? ((p.summary?.v2IntCost !== undefined && p.summary?.v2IntCost !== null) ? Number(p.summary.v2IntCost) : Number(p.summary?.totalIntCost || 0))
      : null;

    const estMargin = isV2
      ? ((p.summary?.v1Margin !== undefined && p.summary?.v1Margin !== null)
          ? Number(p.summary.v1Margin)
          : (v1Snap ? Number(v1Snap.wemoMargin || 0) : Number(p.summary?.wemoMargin || 0)))
      : Number(p.summary?.wemoMargin ?? p.summary?.v1Margin ?? 0);
    const actualMargin = isV2
      ? ((p.summary?.v2Margin !== undefined && p.summary?.v2Margin !== null) ? Number(p.summary.v2Margin) : Number(p.summary?.wemoMargin || 0))
      : null;

    const estCostTaxed = Math.round(estCost * (1 + taxRate));
    const actualCostTaxed = actualCost !== null ? Math.round(actualCost * (1 + taxRate)) : null;

    const costCellHtml = actualCostTaxed !== null
      ? `<div class="text-[10px] text-slate-400">預估 $${fmt(estCostTaxed)}（未稅 $${fmt(estCost)}）</div><div class="font-bold ${actualCost > estCost ? 'text-rose-600' : (actualCost < estCost ? 'text-emerald-700' : 'text-blue-700')}">實際 $${fmt(actualCostTaxed)}</div><div class="text-[10px] text-slate-400">實際未稅 $${fmt(actualCost)}</div>`
      : `<div class="font-bold text-slate-900">預估 $${fmt(estCostTaxed)}</div><div class="text-[10px] text-slate-400">未稅 $${fmt(estCost)}</div>`;

    const marginCellHtml = actualMargin !== null
      ? `<div class="text-[11px] text-slate-400">預估 ${fmtDec(estMargin, 1)}%</div><div class="font-bold ${actualMargin < estMargin ? 'text-rose-600' : 'text-emerald-700'}">實際 ${fmtDec(actualMargin, 1)}%</div>`
      : `<div class="font-semibold text-emerald-700">預估 ${fmtDec(estMargin, 1)}%</div><div class="text-[11px] text-slate-400">實際 —</div>`;

    return `
      <tr class="${isCurrent ? 'bg-emerald-50/40' : 'hover:bg-slate-50'} transition">
        <td class="py-3 px-4">
          <div class="font-bold text-slate-900 flex items-center gap-1.5">
            ${escapeHtml(p.projectName || '未命名專案')}
            ${isCurrent ? '<span class="px-1.5 py-0.5 text-[10px] rounded bg-emerald-600 text-white">編輯中</span>' : ''}
          </div>
          <div class="text-[11px] text-slate-500 mt-0.5">${escapeHtml(p.clientName || '未填寫客戶')} ${p.notes ? '・' + escapeHtml(p.notes) : ''}</div>
        </td>
        <td class="py-3 px-3 whitespace-nowrap text-slate-600">
          ${(() => {
            const { start, end } = getProjectSchedule(p);
            if (!start && !end) return '<span class="text-slate-400">未設定</span>';
            return `<div class="font-medium">${escapeHtml(start || '—')}</div><div class="text-[10px] text-slate-400">～ ${escapeHtml(end || '—')}</div>`;
          })()}
        </td>
        <td class="py-3 px-3 whitespace-nowrap"><div class="flex items-center gap-1">${modeTag}${stageTag}</div></td>
        <td class="py-3 px-3 text-right whitespace-nowrap">
          <div class="font-bold text-slate-900">$${fmt(priceTaxed)}</div>
          <div class="text-[10px] text-slate-400">未稅 $${fmt(priceUntaxed)}</div>
        </td>
        <td class="py-3 px-3 text-right whitespace-nowrap">${costCellHtml}</td>
        <td class="py-3 px-3 text-right whitespace-nowrap">${marginCellHtml}</td>
        <td class="py-3 px-3 text-slate-500 whitespace-nowrap">${updatedStr}</td>
        <td class="py-3 px-4 text-right whitespace-nowrap">
          <div class="inline-flex items-center gap-1.5">
            <button onclick="openProjectForEdit('${p.id}')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 font-semibold transition">開啟編輯</button>
            <button onclick="duplicateSavedProject('${p.id}')" class="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-slate-200 font-medium transition">複製</button>
            <button onclick="requestDeleteProject('${p.id}')" class="px-2 py-1.5 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 font-medium transition">刪除</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

export function openConfirmActionModal(title, desc, btnText, callback, allowSaveFirst = false, exceptionOpts = null) {
  const tEl = document.getElementById('confirm-action-title');
  const dEl = document.getElementById('confirm-action-desc');
  const bEl = document.getElementById('confirm-action-btn');
  const sEl = document.getElementById('confirm-action-save-btn');
  const eEl = document.getElementById('confirm-action-exception-btn');
  if (tEl) tEl.textContent = title;
  if (dEl) dEl.textContent = desc;
  if (bEl) bEl.textContent = btnText;
  if (sEl) sEl.classList.toggle('hidden', !allowSaveFirst);
  ctx.pendingExceptionCallback = exceptionOpts ? exceptionOpts.callback : null;
  if (eEl) {
    eEl.textContent = exceptionOpts?.btnText || '⚡ 例外放行・仍要鎖定';
    eEl.classList.toggle('hidden', !exceptionOpts);
  }
  ctx.pendingConfirmCallback = callback;
  const m = document.getElementById('modal-confirm-action');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}

export function closeConfirmActionModal() {
  ctx.pendingConfirmCallback = null;
  ctx.pendingExceptionCallback = null;
  const m = document.getElementById('modal-confirm-action');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

export async function executeConfirmAction() {
  const cb = ctx.pendingConfirmCallback;
  closeConfirmActionModal();
  if (cb) await cb();
}

export async function executeExceptionConfirmAction() {
  const cb = ctx.pendingExceptionCallback;
  closeConfirmActionModal();
  if (cb) await cb();
}

export async function executeSaveThenConfirmAction() {
  const cb = ctx.pendingConfirmCallback;
  closeConfirmActionModal();
  await saveCurrentProject(false);
  if (cb) await cb();
}

export function openProjectForEdit(id) {
  const proj = ctx.savedProjects.find(p => p.id === id);
  if (!proj || !proj.stateSnapshot) return;
  const doLoad = () => {
    ctx.state = clone(proj.stateSnapshot);
    if (!Array.isArray(ctx.state.vendorQuotes)) ctx.state.vendorQuotes = [];
    if (!Array.isArray(ctx.state.attachments)) ctx.state.attachments = [];
    if (ctx.state.v2Finalized === undefined) ctx.state.v2Finalized = false;
    if (ctx.state.v2ExceptionApproved === undefined) ctx.state.v2ExceptionApproved = false;
    if (ctx.state.v2ExceptionReason === undefined) ctx.state.v2ExceptionReason = '';
    ctx.state.id = proj.id;
    ctx.state.status = proj.status || ctx.state.status || '初估討論中';
    ctx.isDirty = false;
    closeProjectLibrary();
    ctx.renderAll();
    showToast(`已載入專案「${ctx.state.projectName}」繼續編輯`, 'success');
  };
  if (ctx.isDirty) {
    openConfirmActionModal('切換專案確認', `目前專案「${ctx.state.projectName || '未命名專案'}」尚有未儲存的變更，確定要直接切換並載入其他專案嗎？`, '直接切換', doLoad, true);
  } else {
    doLoad();
  }
}

export async function updateSavedProjectStatus(id, newStatus) {
  const proj = ctx.savedProjects.find(p => p.id === id);
  if (!proj) return;
  proj.status = newStatus;
  proj.updatedAt = new Date().toISOString();
  if (proj.stateSnapshot) proj.stateSnapshot.status = newStatus;
  if (ctx.state.id === id) {
    ctx.state.status = newStatus;
    const metaStatus = document.getElementById('meta-status');
    if (metaStatus) metaStatus.value = newStatus;
    updateHeaderStatusBar();
  }
  persistLocalCache();
  if (ctx.isGasConnected && ctx.gasWebAppUrl) {
    try { await gasPost('saveProject', { project: proj }); } catch (err) { console.error('Status update failed:', err); }
  } else if (ctx.isCloudConnected && ctx.db && ctx.currentUser) {
    try { await setDoc(doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects', id), proj); } catch (err) { console.error('Status update failed:', err); }
  }
  showToast(`已更新狀態為「${newStatus}」`, 'success');
}

export async function duplicateSavedProject(id) {
  const proj = ctx.savedProjects.find(p => p.id === id);
  if (!proj) return;
  const now = new Date().toISOString();
  const newId = `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const copy = clone(proj);
  copy.id = newId;
  copy.projectName = `${proj.projectName} (複本)`;
  copy.createdAt = now;
  copy.updatedAt = now;
  if (copy.stateSnapshot) {
    copy.stateSnapshot.id = newId;
    copy.stateSnapshot.projectName = copy.projectName;
  }
  ctx.savedProjects.unshift(copy);
  persistLocalCache();
  updateProjectCountBadges();
  renderProjectLibrary();

  if (ctx.isGasConnected && ctx.gasWebAppUrl) {
    try { await gasPost('saveProject', { project: copy }); } catch (err) { console.error(err); }
  } else if (ctx.isCloudConnected && ctx.db && ctx.currentUser) {
    await setDoc(doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects', newId), copy);
  }
  showToast(`已複製為「${copy.projectName}」`, 'success');
}

export function requestDeleteProject(id) {
  const proj = ctx.savedProjects.find(p => p.id === id);
  if (!proj) return;
  openConfirmActionModal('確認刪除專案', `確定要永久刪除專案「${proj.projectName}」嗎？此操作無法復原。`, '確認刪除', async () => {
    ctx.savedProjects = ctx.savedProjects.filter(p => p.id !== id);
    persistLocalCache();
    updateProjectCountBadges();
    renderProjectLibrary();
    if (ctx.isGasConnected && ctx.gasWebAppUrl) {
      try { await gasPost('deleteProject', { id }); } catch (err) { console.error(err); }
    } else if (ctx.isCloudConnected && ctx.db && ctx.currentUser) {
      await deleteDoc(doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects', id));
    }
    if (ctx.state.id === id) {
      ctx.state.id = null;
      markDirty();
    }
    showToast(`已刪除專案「${proj.projectName}」`, 'info');
  }, false);
}

export function requestNewProject() {
  const doCreate = () => {
    ctx.state = createBlankState();
    ctx.isDirty = false;
    ctx.renderAll();
    showToast('已建立空白新專案', 'info');
  };
  if (ctx.isDirty) {
    openConfirmActionModal('建立新專案確認', `目前專案「${ctx.state.projectName || '未命名專案'}」尚有未儲存的變更，確定要捨棄並建立新專案嗎？`, '捨棄並新增', doCreate, true);
  } else {
    doCreate();
  }
}

export function exportAllProjectsJSON() {
  const blob = new Blob([JSON.stringify({ version: '2.0', exportedAt: new Date().toISOString(), projects: ctx.savedProjects }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `wemo-rental-projects-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('已匯出全部專案 JSON 備份', 'success');
}

export function importAllProjectsJSON(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      const list = Array.isArray(parsed.projects) ? parsed.projects : [];
      if (list.length === 0) throw new Error('無專案資料');
      for (const p of list) {
        const pid = p.id || `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        p.id = pid;
        const idx = ctx.savedProjects.findIndex(x => x.id === pid);
        if (idx >= 0) ctx.savedProjects[idx] = p;
        else ctx.savedProjects.unshift(p);
        if (!ctx.isGasConnected && ctx.isCloudConnected && ctx.db && ctx.currentUser) {
          await setDoc(doc(ctx.db, 'artifacts', appId, 'public', 'data', 'wemo_rental_projects', pid), p);
        }
      }
      if (ctx.isGasConnected && ctx.gasWebAppUrl) {
        await gasPost('bulkImportProjects', { projects: list });
      }
      persistLocalCache();
      updateProjectCountBadges();
      renderProjectLibrary();
      showToast(`已成功匯入 ${list.length} 筆專案！`, 'success');
    } catch {
      showToast('匯入失敗：請確認為合法的專案備份 JSON 檔。', 'error');
    }
    event.target.value = '';
  };
  reader.readAsText(file);
}

// =============================================================================
// LOCAL FILE STORE & VIEWER (INDEXEDDB + PDF.JS)
// =============================================================================
function openLocalFileDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = indexedDB.open('wemo_rental_files_v1', 1);
    req.onupgradeneeded = (e) => {
      const idb = e.target.result;
      if (!idb.objectStoreNames.contains('files')) idb.createObjectStore('files', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveLocalFile(fileRecord) {
  if (!fileRecord || !fileRecord.id) return;
  ctx.localFileCache.set(fileRecord.id, fileRecord);
  try {
    const idb = await openLocalFileDb();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction('files', 'readwrite');
      tx.objectStore('files').put(fileRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB persist skipped, using memory cache:', err);
  }
}

async function getLocalFile(fileId) {
  if (!fileId) return null;
  if (ctx.localFileCache.has(fileId)) return ctx.localFileCache.get(fileId);
  try {
    const idb = await openLocalFileDb();
    const found = await new Promise((resolve, reject) => {
      const tx = idb.transaction('files', 'readonly');
      const req = tx.objectStore('files').get(fileId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    if (found) ctx.localFileCache.set(fileId, found);
    return found;
  } catch { return null; }
}

async function deleteLocalFile(fileId) {
  if (!fileId) return;
  ctx.localFileCache.delete(fileId);
  try {
    const idb = await openLocalFileDb();
    const tx = idb.transaction('files', 'readwrite');
    tx.objectStore('files').delete(fileId);
  } catch { /* ignore */ }
}

async function uploadAttachmentToCloud(fileId, fullRec) {
  if (!ctx.isGasConnected || !ctx.gasWebAppUrl) return;
  const base64 = String(fullRec.dataUrl || '').includes(',') ? fullRec.dataUrl.split(',')[1] : '';
  if (!base64) return;
  const att = (ctx.state.attachments || []).find(a => a.id === fileId);
  if (att) { att.cloudStatus = 'uploading'; renderProjectAttachmentsBar(); }
  try {
    const res = await gasPost('uploadFile', {
      name: fullRec.name,
      mimeType: fullRec.mimeType,
      base64,
      projectName: ctx.state.projectName || '未命名專案',
    });
    if (res && res.driveFileId) {
      const target = (ctx.state.attachments || []).find(a => a.id === fileId);
      if (target) {
        target.driveFileId = res.driveFileId;
        target.driveUrl = res.driveUrl || '';
        target.cloudStatus = 'synced';
        markDirty();
        renderProjectAttachmentsBar();
      }
      await saveCurrentProject(false);
      showToast(`☁️ 「${fullRec.name}」已同步至雲端並自動儲存專案！`, 'success');
    }
  } catch (err) {
    console.warn('Cloud file upload failed:', err);
    const target = (ctx.state.attachments || []).find(a => a.id === fileId);
    if (target) { target.cloudStatus = 'local'; renderProjectAttachmentsBar(); }
    showToast(`「${fullRec.name}」雲端上傳失敗，目前僅暫存於本機（請確認 Apps Script 已更新並授權 Drive）`, 'warning');
  }
}

export function registerProjectAttachment(fileObj, category = '附件') {
  if (!fileObj || !fileObj.dataUrl) return null;
  if (!Array.isArray(ctx.state.attachments)) ctx.state.attachments = [];
  const fileId = fileObj.id || `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const uploadedAt = fileObj.uploadedAt || new Date().toISOString();
  const fullRec = {
    id: fileId,
    name: fileObj.name || '未命名檔案',
    mimeType: fileObj.mimeType || 'image/png',
    dataUrl: fileObj.dataUrl,
    category,
    uploadedAt,
  };
  saveLocalFile(fullRec);

  const meta = {
    id: fileId,
    name: fullRec.name,
    mimeType: fullRec.mimeType,
    category,
    uploadedAt,
    driveFileId: fileObj.driveFileId || null,
    driveUrl: fileObj.driveUrl || '',
    cloudStatus: fileObj.driveFileId ? 'synced' : (ctx.isGasConnected ? 'uploading' : 'local'),
  };
  const existingIdx = ctx.state.attachments.findIndex(a => a.id === fileId);
  if (existingIdx >= 0) ctx.state.attachments[existingIdx] = meta;
  else ctx.state.attachments.push(meta);

  renderProjectAttachmentsBar();
  if (!meta.driveFileId && ctx.isGasConnected && ctx.gasWebAppUrl) {
    uploadAttachmentToCloud(fileId, fullRec);
  }
  return fileId;
}

export function handleQuickAttachmentUpload(event) {
  const files = Array.from(event.target?.files || []);
  if (files.length === 0) return;
  const supportedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
  let loadedCount = 0;

  files.forEach(file => {
    const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
    if (!supportedTypes.includes(mimeType) && !mimeType.startsWith('image/')) {
      showToast(`略過不支援的格式：${file.name}`, 'warning');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      showToast(`檔案過大（超過 15MB）：${file.name}`, 'warning');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      registerProjectAttachment({ name: file.name, mimeType, dataUrl: String(e.target.result || '') }, '專案附件');
      markDirty();
      loadedCount++;
      if (loadedCount === 1) showToast(`已新增檢視檔「${file.name}」（點檔名即可檢視）`, 'success');
    };
    reader.readAsDataURL(file);
  });
  event.target.value = '';
}

export function removeProjectAttachment(fileId) {
  if (!Array.isArray(ctx.state.attachments)) return;
  const target = ctx.state.attachments.find(a => a.id === fileId);
  ctx.state.attachments = ctx.state.attachments.filter(a => a.id !== fileId);
  deleteLocalFile(fileId);
  markDirty();
  renderProjectAttachmentsBar();
  showToast(`已移除檔案「${target?.name || '附件'}」`, 'info');
}

export function renderProjectAttachmentsBar() {
  const bar = document.getElementById('project-attachments-bar');
  if (!bar) return;
  const list = Array.isArray(ctx.state.attachments) ? ctx.state.attachments : [];
  if (list.length === 0) {
    bar.innerHTML = `<span class="text-[11px] text-slate-400">尚無上傳檔案（於委刊單、階段 2 報價單上傳，或點右側新增後，點檔名即可檢視）</span>`;
    return;
  }
  bar.innerHTML = list.map(att => {
    const isPdf = att.mimeType === 'application/pdf' || String(att.name || '').toLowerCase().endsWith('.pdf');
    const icon = isPdf ? '📑' : '🖼️';
    const catTag = att.category ? `<span class="text-[10px] text-slate-500">[${escapeHtml(att.category)}]</span>` : '';
    const cloudIcon = att.driveFileId
      ? `<span title="已同步至雲端，其他帳號可檢視">☁️</span>`
      : (att.cloudStatus === 'uploading' ? `<span title="上傳雲端中..." class="animate-pulse">⏳</span>` : '');
    return `
      <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50/80 border border-blue-200 text-[11px] max-w-[280px]">
        <button type="button" onclick="openFileViewer('${att.id}', '${escapeHtml(att.name)}')" class="inline-flex items-center gap-1 text-blue-700 hover:text-blue-900 font-semibold truncate cursor-pointer" title="點擊於平台內檢視原檔">
          <span>${icon}</span>${cloudIcon}${catTag}<span class="underline truncate">${escapeHtml(att.name)}</span>
        </button>
        <button type="button" onclick="removeProjectAttachment('${att.id}')" class="text-slate-400 hover:text-rose-600 font-bold pl-0.5 leading-none" title="移除此檔案">&times;</button>
      </span>
    `;
  }).join('');
}

function dataUrlToUint8Array(dataUrl) {
  const parts = String(dataUrl || '').split(',');
  const binStr = atob(parts[1] || '');
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  return bytes;
}

function dataUrlToBlobUrl(dataUrl, fallbackMime = 'application/octet-stream') {
  try {
    const parts = String(dataUrl || '').split(',');
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
    return URL.createObjectURL(new Blob([dataUrlToUint8Array(dataUrl)], { type: mime }));
  } catch { return null; }
}

async function renderPdfToViewer(fileObj, bodyEl) {
  bodyEl.className = 'flex-1 overflow-auto bg-slate-100/90 p-4 flex items-center justify-center min-h-[340px]';
  bodyEl.innerHTML = `<div class="flex flex-col items-center justify-center gap-3 py-12 text-slate-600 text-xs font-semibold"><span>正在將 PDF 渲染為預覽畫面...</span></div>`;
  try {
    if (typeof window.pdfjsLib === 'undefined') throw new Error('PDF 預覽引擎尚未載入完成');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const pdfBytes = dataUrlToUint8Array(fileObj.dataUrl);
    let pdfDoc;
    try { pdfDoc = await window.pdfjsLib.getDocument({ data: pdfBytes }).promise; }
    catch { pdfDoc = await window.pdfjsLib.getDocument({ data: pdfBytes, disableWorker: true }).promise; }

    const wrap = document.createElement('div');
    wrap.id = 'file-viewer-pdf-pages';
    wrap.className = 'w-full flex flex-col items-center gap-4 py-1';
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1.6 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.className = 'file-viewer-pdf-canvas max-w-full h-auto rounded-xl shadow-md border border-slate-200 bg-white cursor-zoom-in transition';
      canvas.onclick = () => toggleFileViewerZoom();
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;

      const pageCard = document.createElement('div');
      pageCard.className = 'w-full flex flex-col items-center gap-1.5';
      if (pdfDoc.numPages > 1) {
        const label = document.createElement('div');
        label.className = 'text-[11px] font-semibold text-slate-500';
        label.textContent = `第 ${pageNum} / ${pdfDoc.numPages} 頁`;
        pageCard.appendChild(label);
      }
      pageCard.appendChild(canvas);
      wrap.appendChild(pageCard);
    }
    bodyEl.innerHTML = '';
    bodyEl.className = 'flex-1 overflow-auto bg-slate-100/90 p-4 flex flex-col items-center min-h-[340px]';
    bodyEl.appendChild(wrap);
    const btnZoom = document.getElementById('btn-file-viewer-zoom');
    if (btnZoom) { btnZoom.classList.remove('hidden'); btnZoom.textContent = '🔍 放大原尺寸'; }
  } catch {
    bodyEl.className = 'flex-1 overflow-auto bg-slate-100/90 p-4 flex items-center justify-center min-h-[340px]';
    bodyEl.innerHTML = `<div class="max-w-md text-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3 text-xs"><div class="text-3xl">📑</div><div class="text-sm font-bold text-slate-900">PDF 預覽載入失敗</div><p class="text-slate-600">請點擊右上角 <strong>「⬇️ 下載檔案」</strong> 直接於本機開啟檢視。</p></div>`;
  }
}

function revokeCurrentViewerBlob() {
  if (ctx.currentViewerBlobUrl) {
    try { URL.revokeObjectURL(ctx.currentViewerBlobUrl); } catch { /* ignore */ }
    ctx.currentViewerBlobUrl = null;
  }
}

export function showFileInViewer(fileObj) {
  revokeCurrentViewerBlob();
  ctx.currentViewerFile = fileObj;
  ctx.isViewerZoomed = false;

  const modal = document.getElementById('modal-file-viewer');
  const titleEl = document.getElementById('file-viewer-title');
  const catEl = document.getElementById('file-viewer-category');
  const bodyEl = document.getElementById('file-viewer-body');
  const metaEl = document.getElementById('file-viewer-meta');
  const btnZoom = document.getElementById('btn-file-viewer-zoom');
  const btnNewTab = document.getElementById('btn-file-viewer-newtab');
  const btnDl = document.getElementById('btn-file-viewer-download');
  if (!modal || !bodyEl) return;

  if (titleEl) titleEl.textContent = fileObj.name || '檔案檢視';
  if (catEl) catEl.textContent = fileObj.category || '檔案檢視';
  const isPdf = fileObj.mimeType === 'application/pdf' || String(fileObj.name || '').toLowerCase().endsWith('.pdf');
  const blobUrl = dataUrlToBlobUrl(fileObj.dataUrl, fileObj.mimeType);
  ctx.currentViewerBlobUrl = blobUrl;

  if (btnDl) btnDl.classList.remove('hidden');
  if (btnNewTab) {
    if (blobUrl && !isPdf) { btnNewTab.href = blobUrl; btnNewTab.classList.remove('hidden'); }
    else btnNewTab.classList.add('hidden');
  }

  if (isPdf) {
    if (btnZoom) btnZoom.classList.add('hidden');
    renderPdfToViewer(fileObj, bodyEl);
  } else {
    bodyEl.className = 'flex-1 overflow-auto bg-slate-100/90 p-4 flex items-center justify-center min-h-[340px]';
    if (btnZoom) { btnZoom.classList.remove('hidden'); btnZoom.textContent = '🔍 放大原尺寸'; }
    bodyEl.innerHTML = `<img id="file-viewer-img" src="${fileObj.dataUrl}" onclick="toggleFileViewerZoom()" alt="${escapeHtml(fileObj.name || '圖片預覽')}" class="max-h-[72vh] max-w-full rounded-xl shadow-md border border-slate-200 bg-white object-contain cursor-zoom-in transition" />`;
  }

  if (metaEl) {
    const timeStr = fileObj.uploadedAt ? new Date(fileObj.uploadedAt).toLocaleString('zh-TW') : '剛才';
    metaEl.textContent = `上傳時間：${timeStr} ｜ 平台內建檢視器（已支援雲端跨帳號同步檢視）`;
  }
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

export async function openFileViewer(fileId, fallbackName = '') {
  const fileObj = await getLocalFile(fileId);
  if (fileObj && fileObj.dataUrl) { showFileInViewer(fileObj); return; }

  const meta = (ctx.state.attachments || []).find(a => a.id === fileId);
  const modal = document.getElementById('modal-file-viewer');
  const titleEl = document.getElementById('file-viewer-title');
  const catEl = document.getElementById('file-viewer-category');
  const bodyEl = document.getElementById('file-viewer-body');
  if (!modal || !bodyEl) return;

  if (meta?.driveFileId && ctx.isGasConnected && ctx.gasWebAppUrl) {
    revokeCurrentViewerBlob();
    ctx.currentViewerFile = null;
    if (titleEl) titleEl.textContent = meta.name || fallbackName || '載入雲端檔案中...';
    if (catEl) catEl.textContent = meta.category || '雲端檔案';
    ['btn-file-viewer-zoom', 'btn-file-viewer-newtab', 'btn-file-viewer-download'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    bodyEl.className = 'flex-1 overflow-auto bg-slate-100/90 p-4 flex items-center justify-center min-h-[340px]';
    bodyEl.innerHTML = `<div class="flex flex-col items-center justify-center gap-3 py-12 text-slate-600 text-xs font-semibold"><svg class="animate-spin h-6 w-6 text-indigo-600" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path></svg><span>正在從雲端讀取「${escapeHtml(meta.name)}」...</span></div>`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    try {
      const res = await gasPost('getFile', { driveFileId: meta.driveFileId });
      if (res && res.base64) {
        const mimeType = res.mimeType || meta.mimeType || 'application/octet-stream';
        const dataUrl = `data:${mimeType};base64,${res.base64}`;
        const cloudRec = {
          id: fileId,
          name: meta.name || res.name || fallbackName,
          mimeType,
          dataUrl,
          category: meta.category || '雲端附件',
          uploadedAt: meta.uploadedAt,
          driveFileId: meta.driveFileId,
        };
        await saveLocalFile(cloudRec);
        showFileInViewer(cloudRec);
        return;
      }
      throw new Error('雲端未回傳檔案內容');
    } catch (err) {
      console.warn('Cloud file fetch failed:', err);
      bodyEl.innerHTML = `<div class="max-w-md text-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3 text-xs"><div class="text-3xl">⚠️</div><div class="text-sm font-bold text-rose-700">無法從雲端載入此檔案</div><p class="text-slate-600">可能原因：檔案已被從 Google 雲端硬碟刪除，或 Apps Script 尚未授權 Drive 權限。</p></div>`;
      return;
    }
  }

  revokeCurrentViewerBlob();
  ctx.currentViewerFile = null;
  if (titleEl) titleEl.textContent = meta?.name || fallbackName || '找不到原檔';
  if (catEl) catEl.textContent = meta?.category || '檔案提示';
  ['btn-file-viewer-zoom', 'btn-file-viewer-newtab', 'btn-file-viewer-download'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
  bodyEl.innerHTML = `<div class="max-w-md text-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm space-y-3 text-xs"><div class="text-3xl">💻</div><div class="text-sm font-bold text-slate-900">此檔案尚未同步至雲端</div><p class="text-slate-600 leading-relaxed">此檔案為舊版僅儲存在原上傳電腦的檔案。請在原電腦重新上傳並儲存專案，之後所有帳號即可跨裝置直接於平台內檢視。</p></div>`;
  modal.classList.remove('hidden');
  modal.classList.add('flex');
}

export function closeFileViewer() {
  revokeCurrentViewerBlob();
  ctx.currentViewerFile = null;
  const modal = document.getElementById('modal-file-viewer');
  if (modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
}

export function toggleFileViewerZoom() {
  const img = document.getElementById('file-viewer-img');
  const canvases = document.querySelectorAll('.file-viewer-pdf-canvas');
  const btn = document.getElementById('btn-file-viewer-zoom');
  if (!img && canvases.length === 0) return;
  ctx.isViewerZoomed = !ctx.isViewerZoomed;
  if (img) {
    img.className = ctx.isViewerZoomed
      ? 'max-w-none rounded-xl shadow-md border border-slate-200 bg-white cursor-zoom-out'
      : 'max-h-[72vh] max-w-full rounded-xl shadow-md border border-slate-200 bg-white object-contain cursor-zoom-in transition';
  }
  canvases.forEach(c => {
    c.className = ctx.isViewerZoomed
      ? 'file-viewer-pdf-canvas max-w-none rounded-xl shadow-md border border-slate-200 bg-white cursor-zoom-out'
      : 'file-viewer-pdf-canvas max-w-full h-auto rounded-xl shadow-md border border-slate-200 bg-white cursor-zoom-in transition';
  });
  if (btn) btn.textContent = ctx.isViewerZoomed ? '🔎 恢復適合視窗' : '🔍 放大原尺寸';
}

export function downloadCurrentViewerFile() {
  if (!ctx.currentViewerFile || !ctx.currentViewerFile.dataUrl) return;
  const a = document.createElement('a');
  a.href = ctx.currentViewerBlobUrl || ctx.currentViewerFile.dataUrl;
  a.download = ctx.currentViewerFile.name || 'wemo-attachment';
  a.click();
}
