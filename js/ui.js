// =============================================================================
// js/ui.js — 主畫面渲染、設定與摘要視窗、事件綁定與系統初始化入口
// =============================================================================

import {
  DEFAULT_RULES, DEFAULT_CATALOG, ctx,
  clone, fmt, fmtDec, fmtUnit, formatDiscountZh, escapeHtml,
  showToast, markDirty, updateHeaderStatusBar, syncItemsWithConfig, createBlankState,
} from './state.js';
import {
  getItemMetrics, calculateTotals, syncVendorQuotesToItems,
  exportInternalCSV, exportExternalCSV, copyVendorQuoteCommeetNote,
} from './calc.js';
import {
  initCloudStorage, saveConfig, syncFromGoogleSheet, submitTeamPasscode,
  openCloudSyncModal, closeCloudSyncModal, saveAndTestGasUrl, disconnectGasUrl, copyGasScriptCode,
  openProjectLibrary, closeProjectLibrary, renderProjectLibrary,
  saveCurrentProject, requestNewProject, openProjectForEdit,
  updateSavedProjectStatus, duplicateSavedProject, requestDeleteProject,
  exportAllProjectsJSON, importAllProjectsJSON, exportFilteredProjectsCSV, clearProjectLibraryDateFilter,
  openConfirmActionModal, closeConfirmActionModal, executeConfirmAction,
  executeExceptionConfirmAction, executeSaveThenConfirmAction,
  handleQuickAttachmentUpload, removeProjectAttachment, renderProjectAttachmentsBar,
  openFileViewer, closeFileViewer, toggleFileViewerZoom, downloadCurrentViewerFile,
} from './cloud.js';
import {
  updateAiRouteBadge, saveOptionalGeminiKey,
  openAiQuoteModal, closeAiQuoteModal, handleAiQuoteDrop, handleAiQuoteInputChange,
  loadAiQuoteFile, clearAiQuoteFile, previewCurrentAiQuoteFile,
  appendAiQuoteHint, clearAiQuoteText, runAiQuoteExtraction,
  toggleAiTaxConversion, updateAiMatchField, liveUpdateAiMatchNumber, applyAiQuoteResults,
  openPafModal, closePafModal, handlePafDrop, handlePafInputChange,
  loadPafFile, clearPafFile, previewCurrentPafFile, setPafMode,
  generatePafFromWorkspace, runPafExtraction, updatePafField, updatePafPriceField,
  updatePafItemField, addPafItemRow, removePafItemRow, applyPafToMainWorkspace, downloadPafWordDoc,
} from './ai-paf.js';

// =============================================================================
// WORKSPACE INTERACTIONS & EXAMPLES
// =============================================================================
function openUpdateGuideModal() {
  const m = document.getElementById('modal-update-guide');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}
function closeUpdateGuideModal() {
  const m = document.getElementById('modal-update-guide');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

function guardExampleLoad(exampleLabel, loadFn, force = false) {
  if (force) { loadFn(); return; }
  if (ctx.isDirty) {
    openConfirmActionModal(`載入「${exampleLabel}」將覆蓋目前內容`, `目前專案「${ctx.state.projectName || '未命名專案'}」尚有未儲存的變更，建議先存檔再載入範例。`, '直接覆蓋', loadFn, true);
  } else if (ctx.state.id) {
    openConfirmActionModal(`確定要切換為「${exampleLabel}」？`, `您目前正在編輯已存檔的專案「${ctx.state.projectName || '未命名專案'}」，載入範例將會切換工作區。`, '確認切換', loadFn, false);
  } else {
    loadFn();
  }
}

function loadDirectExample(force = false, closeLibAfter = false) {
  const doLoad = () => {
    ctx.state = createBlankState();
    ctx.state.mode = 'short';
    ctx.state.projectName = '租車_活動工作車短租 (7台範例)';
    ctx.state.clientName = '範例活動公關公司';
    ctx.state.pickupLocation = '活動現場指定點交';
    ctx.state.depositPerBike = 2000;
    ctx.state.mileageKm = 50;
    ctx.state.costPerKm = 6.8;
    ctx.state.dispatchPerBike = 400;
    ctx.state.pricingMode = 'manual';
    ctx.state.targetMargin = 50.0;
    ctx.state.manualPrice = 10500;
    ctx.state.manualPriceTaxed = Math.round(10500 * 1.05);
    ctx.state.items.forEach(item => {
      if (item.id === 'short_bike') {
        item.qty = 7;
        item.duration = 1;
        item.listPrice = 1500;
        item.intProd = 340;
        item.intLabor = 400;
      }
    });
    ctx.isDirty = false;
    if (closeLibAfter) closeProjectLibrary();
    renderAll();
    showToast('已載入活動短租範例（7台 × $1,500 = $10,500；成本 50km×$6.8 + $400調度 = $740/台）', 'success');
  };
  guardExampleLoad('活動短租範例', doLoad, force);
}

function loadAgencyExample(force = false, closeLibAfter = false) {
  const doLoad = () => {
    ctx.state = createBlankState();
    ctx.state.mode = 'long';
    ctx.state.projectName = '租車_連鎖房仲公務車隊 (長租範例)';
    ctx.state.clientName = '範例不動產經紀股份有限公司';
    ctx.state.pickupLocation = '大安區門市分批點交';
    ctx.state.depositPerBike = 3000;
    ctx.state.pricingMode = 'auto';
    ctx.state.targetMargin = 45.0;
    ctx.state.items.forEach(item => {
      if (item.id === 'long_bike') { item.qty = 15; item.duration = 3; }
      if (item.id === 'battery_swap') { item.qty = 15; item.duration = 3; }
      if (item.id === 'backup_bike') { item.qty = 1; item.duration = 3; }
      if (item.id === 'cargo_rack') { item.qty = 15; item.duration = 1; }
    });
    ctx.isDirty = false;
    if (closeLibAfter) closeProjectLibrary();
    renderAll();
    showToast('已載入企業長租範例（15台公務車 × 3個月 ＋ 電池資費 ＋ 貨物架）', 'success');
  };
  guardExampleLoad('企業長租範例', doLoad, force);
}


function updateMileageFormula(field, val) {
  const n = Math.max(0, Number(val) || 0);
  ctx.state[field] = n;
  const km = Number(ctx.state.mileageKm ?? 50);
  const perKm = Number(ctx.state.costPerKm ?? 6.8);
  const dispatch = Number(ctx.state.dispatchPerBike ?? 400);
  const mileageCost = Number((km * perKm).toFixed(2));
  const bikeItem = ctx.state.items.find(i => i.id === 'short_bike');
  if (bikeItem) {
    bikeItem.intProd = mileageCost;
    bikeItem.intLabor = dispatch;
    bikeItem.name = `活動短租車輛（含 ${km}km 里程＋調度）`;
  }
  markDirty();
  renderAll({ skipTableRebuild: false });
}

function renderMileageFormulaBar() {
  const tbody = document.getElementById('catalog-tbody');
  if (!tbody) return;
  const tableWrap = tbody.closest('table')?.parentElement;
  if (!tableWrap) return;
  let bar = document.getElementById('rental-mileage-formula-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'rental-mileage-formula-bar';
    bar.className = 'mb-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200/90 flex flex-wrap items-center justify-between gap-3 text-xs';
    tableWrap.parentElement.insertBefore(bar, tableWrap);
  }
  const km = Number(ctx.state.mileageKm ?? 50);
  const perKm = Number(ctx.state.costPerKm ?? 6.8);
  const dispatch = Number(ctx.state.dispatchPerBike ?? 400);
  const mileageCost = Math.round(km * perKm * 100) / 100;
  const unitTotal = Math.round((mileageCost + dispatch) * 100) / 100;

  bar.innerHTML = `
    <div class="flex flex-wrap items-center gap-2">
      <span class="font-bold text-amber-900">🛵 短租單台成本公式：</span>
      <label class="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-200">
        <span class="text-slate-500">里程</span>
        <input type="number" min="0" step="5" value="${km}" class="w-14 text-right font-bold text-slate-900 outline-none tabular-nums" onchange="updateMileageFormula('mileageKm', this.value)" />
        <span class="text-slate-500">km</span>
      </label>
      <span class="font-bold text-slate-400">×</span>
      <label class="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-amber-200">
        <span class="text-slate-500">$</span>
        <input type="number" min="0" step="0.1" value="${perKm}" class="w-14 text-right font-bold text-slate-900 outline-none tabular-nums" onchange="updateMileageFormula('costPerKm', this.value)" />
        <span class="text-slate-500">/km</span>
      </label>
      <span class="font-bold text-slate-400">＋</span>
      <label class="inline-flex items-center gap-1 bg-white px-2 py-1 rounded-lg border border-rose-200">
        <span class="text-rose-700 font-semibold">調度費 $</span>
        <input type="number" min="0" step="50" value="${dispatch}" class="w-16 text-right font-bold text-rose-700 outline-none tabular-nums" onchange="updateMileageFormula('dispatchPerBike', this.value)" />
      </label>
    </div>
    <div class="font-extrabold text-amber-950 tabular-nums">
      ＝ 內部里程 $${fmtUnit(mileageCost)} ＋ 調度 $${fmt(dispatch)} ＝ <span class="text-emerald-700 text-sm">$${fmtUnit(unitTotal)} / 台</span>
    </div>
  `;
}


function navigateToPlatform(targetKey) {
  const urls = {
    voucher: 'https://bdwemo.github.io/wemovoucher/',
    ad: 'https://bdwemo.github.io/wemoadprice/',
    rental: 'https://bdwemo.github.io/wemorental/',
  };
  const base = urls[targetKey];
  if (!base || targetKey === 'rental') return;
  const code = (ctx.state?.bundleCode || '').trim();
  const dest = code ? `${base}?bundle=${encodeURIComponent(code)}` : base;
  window.location.href = dest;
}

function renderPlatformSwitcherBar() {
  if (document.getElementById('wemo-platform-switcher-bar')) return;
  const header = document.querySelector('header');
  if (!header) return;
  const nav = document.createElement('div');
  nav.id = 'wemo-platform-switcher-bar';
  nav.className = 'w-full border-b border-slate-200 bg-slate-50/90 no-print';
  const tabs = [
    { key: 'voucher', label: '🎫 騎乘票券' },
    { key: 'ad', label: '🛵 廣告版位' },
    { key: 'rental', label: '⚡ 企業租車' },
  ];
  nav.innerHTML = `
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="inline-flex items-center gap-1 p-0.5 rounded-lg border bg-slate-100 border-slate-200">
        ${tabs.map(t => `<button type="button" onclick="navigateToPlatform('${t.key}')" class="px-2.5 py-1 rounded-md font-bold transition ${t.key === 'rental' ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200' : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'}">${t.label}</button>`).join('')}
      </div>
      <div class="text-[11px] text-slate-500 hidden sm:block">WeMo B2B 業務報價協作平台・填入母專案編號切換可自動帶入關聯</div>
    </div>
  `;
  header.insertBefore(nav, header.firstChild);
}


function applyThemeAVisuals() {
  if (!document.getElementById('wemo-theme-a-style')) {
    const st = document.createElement('style');
    st.id = 'wemo-theme-a-style';
    st.textContent = `
  header {
    background: linear-gradient(180deg, #0f172a 0%, #111827 100%) !important;
    border-bottom: 1px solid #1e293b !important;
    color: #f8fafc !important;
  }
  header h1, header #header-project-title, header .text-slate-900 { color: #f8fafc !important; }
  header .text-slate-700, header .text-slate-600 { color: #cbd5e1 !important; }
  header .text-slate-500, header .text-slate-400 { color: #94a3b8 !important; }
  header button.bg-white, header a.bg-white, header .bg-slate-100:not(#wemo-platform-switcher-bar *) {
    background-color: #1e293b !important;
    border-color: #334155 !important;
    color: #e2e8f0 !important;
  }
  header button.bg-white:hover, header a.bg-white:hover, header .bg-slate-100:not(#wemo-platform-switcher-bar *):hover {
    background-color: #334155 !important;
    color: #ffffff !important;
  }
  header #btn-mode-direct.bg-white, header #btn-mode-agency.bg-white {
    background-color: #10b981 !important;
    border-color: #10b981 !important;
    color: #022c22 !important;
  }
`;
    document.head.appendChild(st);
  }
  // 確保三個平台的切換列統一為方案 A 深邃暗色風格
  const nav = document.getElementById('wemo-platform-switcher-bar');
  if (nav) {
    nav.className = 'w-full border-b border-slate-800 bg-slate-950/95 no-print';
    const tabs = [
      { key: 'voucher', label: '🎫 騎乘票券' },
      { key: 'ad', label: '🛵 廣告版位' },
      { key: 'rental', label: '⚡ 企業租車' },
    ];
    nav.innerHTML = `
      <div class="max-w-7xl mx-auto px-4 sm:px-6 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div class="inline-flex items-center gap-1 p-0.5 rounded-lg border bg-slate-900 border-slate-700/80">
          ${tabs.map(t => `<button type="button" onclick="navigateToPlatform('${t.key}')" class="px-2.5 py-1 rounded-md font-bold transition ${t.key === 'rental' ? 'bg-emerald-500 text-slate-950 shadow-xs' : 'text-slate-300 hover:text-white hover:bg-slate-800'}">${t.label}</button>`).join('')}
        </div>
        <div class="text-[11px] text-slate-400 hidden sm:block">WeMo B2B 業務報價協作平台・填入母專案編號切換可自動帶入關聯</div>
      </div>
    `;
  }
  // 在標題旁補上方案 A 專屬小 Icon（若尚未插入）
  if (!document.getElementById('wemo-theme-a-icon')) {
    const header = document.querySelector('header');
    const titleEl = header?.querySelector('h1, #header-project-title');
    if (titleEl && titleEl.parentElement) {
      const badge = document.createElement('div');
      badge.id = 'wemo-theme-a-icon';
      badge.className = 'w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-400 to-amber-300 flex items-center justify-center shadow-md shrink-0';
      badge.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-slate-950" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg>`;
      // 若為廣告/租車平台，將原本純文字或舊綠底圓角方塊替換為統一風格小 Icon
      const existingIcon = titleEl.parentElement.parentElement?.querySelector('.bg-emerald-600.text-white.rounded-xl, .bg-emerald-500.rounded-xl');
      if (existingIcon && existingIcon.tagName === 'DIV') {
        existingIcon.replaceWith(badge);
      } else if (!false) {
        titleEl.parentElement.insertBefore(badge, titleEl.parentElement.firstChild);
        titleEl.parentElement.classList.add('flex', 'items-center', 'gap-2.5');
      }
    }
  }
}

function renderBundleCodeField() {
  const projInput = document.getElementById('meta-project');
  if (!projInput || !projInput.parentElement) return;
  let wrap = document.getElementById('meta-bundle-code-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'meta-bundle-code-wrap';
    wrap.className = 'sm:col-span-1 lg:col-span-2';
    wrap.innerHTML = `
      <label class="block text-[11px] font-semibold text-indigo-700 mb-1">🔗 組合包母專案編號（選填）</label>
      <input id="meta-bundle-code" type="text" placeholder="例：2026-TM-01（跨平台合併用）"
        class="w-full px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50/40 focus:bg-white text-xs font-semibold text-indigo-900 outline-none focus:ring-2 focus:ring-indigo-500"
        oninput="updateMeta('bundleCode', this.value)" />
    `;
    projInput.parentElement.insertAdjacentElement('afterend', wrap);
  }
  const el = document.getElementById('meta-bundle-code');
  if (el && document.activeElement !== el) el.value = ctx.state.bundleCode || '';
}

function applyUrlBundleParamIfPresent() {
  try {
    const params = new URLSearchParams(window.location.search);
    const b = (params.get('bundle') || '').trim();
    if (b && !ctx.state.id && !ctx.state.bundleCode) {
      ctx.state.bundleCode = b;
      showToast(`已自動帶入組合包母專案編號：${b}`, 'info');
    }
  } catch { /* ignore */ }
}

function updateMeta(field, val) {
  ctx.state[field] = val;
  markDirty();
  if (ctx.state.activeTab === 'external') renderExternalDocument(calculateTotals());
}

function setMode(newMode) {
  if (ctx.state.mode === newMode) return;
  ctx.state.mode = newMode === 'long' ? 'long' : 'short';
  ctx.state.targetMargin = ctx.state.mode === 'long' ? ctx.appConfig.rules.long.defaultTargetMargin : ctx.appConfig.rules.short.defaultTargetMargin;
  markDirty();
  renderAll();
}

function setActiveTab(tab) { ctx.state.activeTab = tab; renderAll(); }

function setPricingMode(pm) {
  ctx.state.pricingMode = pm;
  if (pm === 'manual' && !ctx.state.manualPriceTaxed && !ctx.state.manualPrice) {
    const currentCalc = calculateTotals();
    ctx.state.manualPriceTaxed = currentCalc.projectPriceTaxed;
    ctx.state.manualPrice = currentCalc.projectPrice;
  }
  markDirty();
  renderAll();
}

function updateTargetMargin(val) {
  const n = Number(val);
  if (!isNaN(n)) { ctx.state.targetMargin = Math.max(0, Math.min(99, n)); ctx.state.pricingMode = 'auto'; markDirty(); renderAll(); }
}

function updateManualPrice(val) {
  const n = Number(val);
  if (!isNaN(n)) {
    const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
    const taxed = Math.max(0, Math.round(n));
    ctx.state.manualPriceTaxed = taxed;
    ctx.state.manualPrice = Math.round(taxed / (1 + taxRate));
    ctx.state.pricingMode = 'manual';
    markDirty();
    renderAll();
  }
}

function applyQuickDiscount(ratio) {
  const calc = calculateTotals();
  if (calc.totalListPrice <= 0) { showToast('請先輸入至少一個版位的數量', 'warning'); return; }
  const untaxed = Math.round(calc.totalListPrice * ratio);
  ctx.state.pricingMode = 'manual';
  ctx.state.manualPrice = untaxed;
  ctx.state.manualPriceTaxed = Math.round(untaxed * (1 + calc.taxRate));
  markDirty();
  renderAll();
}

function updateAgencyParam(key, val) {
  const n = Number(val);
  if (!isNaN(n)) { markDirty(); renderAll(); }
}

function updateItemField(idx, field, val) {
  const item = ctx.state.items[idx];
  if (!item) return;
  const isCostOverrideField = field === 'customIntProd' || field === 'customIntLabor' || field === 'customExtProd';
  if (isCostOverrideField && (ctx.state.stage !== 'v2' || ctx.state.v2Finalized)) return;
  if (field === 'customIntProd') item.customIntProdTotal = null;
  if (field === 'customIntLabor') item.customIntLaborTotal = null;

  if (val === '' && isCostOverrideField) item[field] = null;
  else if (val === '') item[field] = field === 'duration' ? 1 : 0;
  else { const n = Number(val); item[field] = isNaN(n) ? (field === 'duration' ? 1 : 0) : Math.max(0, n); }
  markDirty();
  renderAll({ skipTableRebuild: true });
}

function normalizeItemInputOnBlur(idx, field, el) {
  const item = ctx.state.items[idx];
  if (!item || !el || el.value !== '') return;
  if (field === 'qty' || field === 'listPrice') el.value = 0;
  else if (field === 'duration') el.value = 1;
  else {
    const m = getItemMetrics(item);
    if (field === 'customIntProd') el.value = m.intProdUnit;
    if (field === 'customIntLabor') el.value = m.intLaborUnit;
    if (field === 'customExtProd') el.value = m.extProdUnit;
  }
}

function removeCustomItem(idx) { ctx.state.items.splice(idx, 1); markDirty(); renderAll(); }

function lockV1AndEnterV2() {
  const calc = calculateTotals();
  ctx.state.v1Snapshot = {
    totalListPrice: calc.totalListPrice, totalIntCost: calc.totalIntCost, totalExtCost: calc.totalExtCost,
    projectPrice: calc.projectPrice, wemoInv: Math.round(calc.projectPrice), wemoGp: Math.round(calc.wemoGp),
    wemoMargin: Number(calc.wemoMargin.toFixed(1)), takenAt: new Date().toISOString(),
  };
  ctx.state.stage = 'v2';
  ctx.state.v2Finalized = false;
  ctx.state.v2FinalizedAt = null;
  if (!Array.isArray(ctx.state.vendorQuotes)) ctx.state.vendorQuotes = [];
  syncVendorQuotesToItems();
  markDirty();
  renderAll();
  showToast('已鎖定 V1 初估基準並進入階段 2，可分批上傳委外報價單或調整成本。', 'success');
}

function returnToV1() {
  ctx.state.stage = 'v1';
  markDirty();
  renderAll();
  showToast('已返回階段 1 檢視（V1 基準與階段 2 報價紀錄皆已保留）。', 'info');
}

function clearV2Overrides() {
  if (ctx.state.v2Finalized) { showToast('最終版本已鎖定，請先點選「🔓 解除最終鎖定」再清空。', 'warning'); return; }
  ctx.state.vendorQuotes = [];
  ctx.state.items.forEach(item => { item.customIntProd = null; item.customIntLabor = null; item.customIntProdTotal = null; item.customIntLaborTotal = null; item.customExtProd = null; });
  markDirty();
  renderAll();
  showToast('已清空階段 2 委外報價與成本覆蓋，還原為 V1 初估成本。', 'info');
}

function finalizeV2Version() {
  const qCount = Array.isArray(ctx.state.vendorQuotes) ? ctx.state.vendorQuotes.length : 0;
  openConfirmActionModal('確認報價皆已提交並鎖定最終版本？', `目前已登錄 ${qCount} 筆委外廠商報價單，鎖定後階段 2 的所有成本欄位將轉為唯讀保護狀態。`, '✅ 確認鎖定最終版本', () => {
    ctx.state.v2Finalized = true;
    ctx.state.v2FinalizedAt = new Date().toISOString();
    markDirty();
    renderAll();
    showToast('🎉 已鎖定階段 2 最終定案版本！記得點選右上角「💾 儲存專案」保存。', 'success');
  }, false);
}

function unlockV2Version() { ctx.state.v2Finalized = false; markDirty(); renderAll(); showToast('已解除最終鎖定，您現在可以繼續補傳報價單或調整成本。', 'info'); }

function removeVendorQuote(quoteId) {
  if (ctx.state.v2Finalized) { showToast('最終版本已鎖定，請先解除鎖定再移除報價單。', 'warning'); return; }
  const target = (ctx.state.vendorQuotes || []).find(q => q.id === quoteId);
  if (!target) return;
  ctx.state.vendorQuotes = ctx.state.vendorQuotes.filter(q => q.id !== quoteId);
  const item = ctx.state.items.find(i => i.id === target.matchedItemId);
  if (item) {
    if (target.costCategory === 'labor') { item.customIntLabor = null; item.customIntLaborTotal = null; }
    else { item.customIntProd = null; item.customIntProdTotal = null; }
  }
  syncVendorQuotesToItems();
  markDirty();
  renderAll();
  showToast(`已移除「${target.itemName || '廠商報價'}」並重新計算成本`, 'info');
}

function setV2Strategy(strategy) { ctx.state.v2Strategy = strategy; markDirty(); renderAll(); }

// Manual Vendor Quote Modal
function openManualVendorQuoteModal() {
  if (ctx.state.stage !== 'v2') { showToast('請先進入階段 2 再登錄委外報價單。', 'warning'); return; }
  if (ctx.state.v2Finalized) { showToast('最終版本已鎖定，請先點選「🔓 解除最終鎖定」再新增報價單。', 'warning'); return; }
  const sel = document.getElementById('mvq-matched-item');
  const sorted = [...ctx.state.items].sort((a, b) => (Number(b.qty) > 0 ? 1 : 0) - (Number(a.qty) > 0 ? 1 : 0));
  if (sel) sel.innerHTML = sorted.map(it => `<option value="${it.id}">${escapeHtml(it.name)}${Number(it.qty) > 0 ? `（本案 ${fmt(it.qty)} ${it.unitQty || ''}）` : '（尚未填數量）'}</option>`).join('');
  onManualVendorItemSelectChange();
  const m = document.getElementById('modal-manual-vendor-quote');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}
function closeManualVendorQuoteModal() {
  const m = document.getElementById('modal-manual-vendor-quote');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}
function onManualVendorItemSelectChange() {
  const itemId = document.getElementById('mvq-matched-item')?.value;
  const item = ctx.state.items.find(i => i.id === itemId);
  const qtyInput = document.getElementById('mvq-qty');
  if (qtyInput && item) qtyInput.value = Math.max(1, Number(item.qty) || 1);
  updateManualVendorPreview();
}
function updateManualVendorPreview() {
  const box = document.getElementById('mvq-preview-box');
  if (!box) return;
  const total = Math.max(0, Number(document.getElementById('mvq-total')?.value) || 0);
  const qty = Math.max(1, Number(document.getElementById('mvq-qty')?.value) || 1);
  const item = ctx.state.items.find(i => i.id === document.getElementById('mvq-matched-item')?.value);
  if (total <= 0) { box.textContent = '自動換算單位成本：請輸入總報價金額'; return; }
  box.textContent = `自動換算單位成本：$${fmt(total)} ÷ ${fmt(qty)} ${item?.unitQty || '個'} = $${fmtUnit(Number((total / qty).toFixed(3)))}（精確總額鎖定 $${fmt(total)}）`;
}
function confirmManualVendorQuote() {
  const vendorName = (document.getElementById('mvq-vendor')?.value || '').trim();
  const itemName = (document.getElementById('mvq-item-name')?.value || '').trim();
  const matchedItemId = document.getElementById('mvq-matched-item')?.value || '';
  const costCategory = document.getElementById('mvq-category')?.value === 'prod' ? 'prod' : 'labor';
  const totalAmount = Math.round(Math.max(0, Number(document.getElementById('mvq-total')?.value) || 0));
  const calcQty = Math.max(1, Number(document.getElementById('mvq-qty')?.value) || 1);
  const note = (document.getElementById('mvq-note')?.value || '').trim();
  if (!itemName || !matchedItemId || totalAmount <= 0) { showToast('請完整填寫品名、對應版位與大於 0 的總報價金額', 'warning'); return; }
  if (!Array.isArray(ctx.state.vendorQuotes)) ctx.state.vendorQuotes = [];
  const targetItem = ctx.state.items.find(i => i.id === matchedItemId);
  if (targetItem && (!targetItem.qty || Number(targetItem.qty) <= 0)) targetItem.qty = calcQty;
  ctx.state.vendorQuotes.push({ id: `vq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, vendorName: vendorName || '委外廠商', itemName, matchedItemId, costCategory, totalAmount, calcQty, note, sourceName: '手動登錄', createdAt: new Date().toISOString() });
  syncVendorQuotesToItems();
  ['mvq-vendor', 'mvq-item-name', 'mvq-total', 'mvq-note'].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
  closeManualVendorQuoteModal();
  markDirty();
  renderAll();
  showToast(`已加入「${itemName}」總報價 $${fmt(totalAmount)}`, 'success');
}

// Add Custom Item Modal
function openAddItemModal() { const m = document.getElementById('modal-add-item'); if (m) { m.classList.remove('hidden'); m.classList.add('flex'); } }
function closeAddItemModal() { const m = document.getElementById('modal-add-item'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
function confirmAddItem() {
  const name = (document.getElementById('new-name')?.value || '').trim();
  if (!name) { showToast('請輸入品項名稱', 'warning'); return; }
  const unitQty = (document.getElementById('new-unit')?.value || '式').trim();
  ctx.state.items.push({
    id: `custom_${Date.now()}`, enabled: true, category: document.getElementById('new-cat')?.value || '客製/其他', name,
    unitQty, unitTime: '次', unit: `次/${unitQty}`, listPrice: Math.max(0, Number(document.getElementById('new-list')?.value) || 0),
    costType: 'fixed', intProd: Math.max(0, Number(document.getElementById('new-int-prod')?.value) || 0),
    intLabor: Math.max(0, Number(document.getElementById('new-int-labor')?.value) || 0),
    extProd: Math.max(0, Number(document.getElementById('new-ext-prod')?.value) || 0),
    isOnline: (document.getElementById('new-type')?.value || 'offline') === 'online', tiers: [],
    qty: 1, duration: 1, customIntProd: null, customIntLabor: null, customExtProd: null, isBonus: false, isCustomItem: true,
  });
  document.getElementById('new-name').value = '';
  ['new-list', 'new-int-prod', 'new-int-labor', 'new-ext-prod'].forEach(id => { const el = document.getElementById(id); if (el) el.value = '0'; });
  closeAddItemModal(); markDirty(); renderAll();
  showToast(`已新增客製品項「${name}」`, 'success');
}

// =============================================================================
// SETTINGS, TIERS & SUMMARY MODAL
// =============================================================================
function openSettingsModal() { renderSettingsModal(); const m = document.getElementById('modal-settings'); if (m) { m.classList.remove('hidden'); m.classList.add('flex'); } }
function closeSettingsModal() { const m = document.getElementById('modal-settings'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }

function renderSettingsModal() {
  const r = ctx.appConfig.rules;
  const map = { 'cfg-direct-target': r.short.defaultTargetMargin, 'cfg-direct-disc': r.short.minDiscount, 'cfg-direct-margin': r.short.minMargin, 'cfg-agency-target': r.long.defaultTargetMargin, 'cfg-agency-disc': r.long.minDiscount, 'cfg-agency-margin': r.long.minMargin, 'cfg-split-comm': 0, 'cfg-split-cash': 0, 'cfg-split-lg': r.split.defaultDepositPerBike, 'cfg-split-tax': r.split.taxRate };
  Object.entries(map).forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });

  const tbody = document.getElementById('settings-catalog-tbody');
  if (!tbody) return;
  tbody.innerHTML = ctx.appConfig.catalog.map((cat, idx) => `
    <tr class="${cat.enabled === false ? 'opacity-50 bg-slate-50' : 'hover:bg-slate-50/70'}">
      <td class="py-2 px-2 text-center"><input type="checkbox" ${cat.enabled !== false ? 'checked' : ''} class="w-4 h-4 accent-emerald-600 cursor-pointer" onchange="updateCatalogField(${idx}, 'enabled', this.checked)" /></td>
      <td class="py-2 px-2"><select class="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white outline-none" onchange="updateCatalogField(${idx}, 'category', this.value)">${['車體', '虛實整合', '數位', '客製/其他'].map(c => `<option value="${c}" ${cat.category === c ? 'selected' : ''}>${c}</option>`).join('')}</select></td>
      <td class="py-2 px-2"><input type="text" value="${escapeHtml(cat.name)}" class="w-full min-w-[150px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white outline-none font-medium" onchange="updateCatalogField(${idx}, 'name', this.value)" /></td>
      <td class="py-2 px-2"><input type="text" value="${escapeHtml(cat.unitQty)}" class="w-full min-w-[60px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-center outline-none" onchange="updateCatalogField(${idx}, 'unitQty', this.value)" /></td>
      <td class="py-2 px-2"><input type="text" value="${escapeHtml(cat.unitTime)}" class="w-full min-w-[60px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-center outline-none" onchange="updateCatalogField(${idx}, 'unitTime', this.value)" /></td>
      <td class="py-2 px-2"><input type="number" min="0" value="${cat.listPrice}" class="w-full min-w-[96px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-right outline-none" onchange="updateCatalogField(${idx}, 'listPrice', Number(this.value) || 0)" /></td>
      <td class="py-2 px-2"><select class="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white outline-none" onchange="updateCatalogField(${idx}, 'costType', this.value)"><option value="fixed" ${cat.costType !== 'tiered' ? 'selected' : ''}>固定單價</option><option value="tiered" ${cat.costType === 'tiered' ? 'selected' : ''}>階梯報價</option></select></td>
      <td class="py-2 px-2 text-right">${cat.costType === 'tiered' ? `<button onclick="openTierModal(${idx})" class="w-full px-2 py-1.5 rounded-lg bg-amber-100 text-amber-800 hover:bg-amber-200 font-semibold whitespace-nowrap">編輯階梯 (${(cat.tiers || []).length})</button>` : `<input type="number" min="0" step="0.1" value="${cat.intProd}" class="w-full min-w-[96px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-right outline-none" onchange="updateCatalogField(${idx}, 'intProd', Number(this.value) || 0)" />`}</td>
      <td class="py-2 px-2"><input type="number" min="0" value="${cat.intLabor}" class="w-full min-w-[80px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-right outline-none" onchange="updateCatalogField(${idx}, 'intLabor', Number(this.value) || 0)" /></td>
      <td class="py-2 px-2"><input type="number" min="0" value="${cat.extProd}" class="w-full min-w-[96px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-right outline-none" onchange="updateCatalogField(${idx}, 'extProd', Number(this.value) || 0)" /></td>
      <td class="py-2 px-2 text-center"><input type="checkbox" ${cat.isOnline ? 'checked' : ''} class="w-4 h-4 accent-sky-600 cursor-pointer" onchange="updateCatalogField(${idx}, 'isOnline', this.checked)" /></td>
      <td class="py-2 px-2 text-center"><button onclick="deleteCatalogItem(${idx})" class="text-slate-400 hover:text-rose-600 font-bold text-sm">&times;</button></td>
    </tr>
  `).join('');
}

function updateRule(group, key, val) { const n = Number(val); if (isNaN(n)) return; ctx.appConfig.rules[group][key] = Math.max(0, n); saveConfig(); renderAll(); showToast('已更新系統紅線與規則設定', 'success'); }
function addNewCatalogItem() { ctx.appConfig.catalog.push({ id: `cat_${Date.now()}`, enabled: true, category: '車體', name: '新租賃項目', unitQty: '台', unitTime: '月', listPrice: 1000, costType: 'fixed', intProd: 0, intLabor: 0, extProd: 0, isOnline: false, tiers: [] }); syncItemsWithConfig(); saveConfig(); renderSettingsModal(); renderAll(); }
function updateCatalogField(idx, field, val) { const cat = ctx.appConfig.catalog[idx]; if (!cat) return; cat[field] = val; if (field === 'costType' && val === 'tiered' && (!cat.tiers || cat.tiers.length === 0)) cat.tiers = [{ minQty: 1, price: Number(cat.intProd) || 0 }]; syncItemsWithConfig(); saveConfig(); renderSettingsModal(); renderAll(); }
function deleteCatalogItem(idx) { ctx.appConfig.catalog.splice(idx, 1); syncItemsWithConfig(); saveConfig(); renderSettingsModal(); renderAll(); }

function openTierModal(idx) {
  const cat = ctx.appConfig.catalog[idx]; if (!cat) return;
  ctx.editingTierItemIndex = idx;
  ctx.draftTiers = clone(Array.isArray(cat.tiers) && cat.tiers.length > 0 ? cat.tiers : [{ minQty: 1, price: Number(cat.intProd) || 0 }]);
  const sub = document.getElementById('tier-modal-subtitle'); if (sub) sub.textContent = `品項：${cat.name}`;
  renderTierRows();
  const m = document.getElementById('modal-tier'); if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}
function closeTierModal() { ctx.editingTierItemIndex = null; const m = document.getElementById('modal-tier'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
function renderTierRows() {
  const c = document.getElementById('tier-rows-container'); if (!c) return;
  c.innerHTML = ctx.draftTiers.map((t, i) => `<div class="flex items-center gap-2"><div class="flex-1 flex items-center gap-1.5"><span class="text-slate-500 whitespace-nowrap">滿</span><input type="number" min="1" value="${t.minQty}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-right font-semibold outline-none" onchange="updateTierRow(${i}, 'minQty', this.value)" /><span class="text-slate-500 whitespace-nowrap">單位，單價 $</span><input type="number" min="0" step="0.1" value="${t.price}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-right font-semibold outline-none" onchange="updateTierRow(${i}, 'price', this.value)" /></div><button onclick="removeTierRow(${i})" class="px-2 py-1.5 rounded-lg bg-rose-50 text-rose-600 font-bold">&times;</button></div>`).join('');
}
function addTierRow() { ctx.draftTiers.push({ minQty: 100, price: 0 }); renderTierRows(); }
function removeTierRow(i) { if (ctx.draftTiers.length <= 1) return; ctx.draftTiers.splice(i, 1); renderTierRows(); }
function updateTierRow(i, field, val) { if (ctx.draftTiers[i]) ctx.draftTiers[i][field] = Math.max(0, Number(val) || 0); }
function saveTierModal() {
  if (ctx.editingTierItemIndex === null || !ctx.appConfig.catalog[ctx.editingTierItemIndex]) return;
  ctx.appConfig.catalog[ctx.editingTierItemIndex].tiers = [...ctx.draftTiers].sort((a, b) => b.minQty - a.minQty);
  syncItemsWithConfig(); saveConfig(); closeTierModal(); renderSettingsModal(); renderAll();
  showToast('已儲存階梯報價級距', 'success');
}

function exportConfigJSON() {
  const blob = new Blob([JSON.stringify(ctx.appConfig, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `wemo-rental-config-${new Date().toISOString().slice(0, 10)}.json`; a.click(); URL.revokeObjectURL(url);
}
function importConfigJSON(event) {
  const file = event.target.files?.[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      if (!parsed.rules || !Array.isArray(parsed.catalog)) throw new Error();
      ctx.appConfig = parsed; syncItemsWithConfig(); saveConfig(); renderSettingsModal(); renderAll();
      showToast('已成功匯入並套用參數設定檔！', 'success');
    } catch { showToast('匯入失敗：請確認為合法的設定檔 JSON。', 'error'); }
    event.target.value = '';
  };
  reader.readAsText(file);
}
function openResetConfirmModal() { const m = document.getElementById('modal-reset-confirm'); if (m) { m.classList.remove('hidden'); m.classList.add('flex'); } }
function closeResetConfirmModal() { const m = document.getElementById('modal-reset-confirm'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
function executeFactoryReset() {
  ctx.appConfig = { version: '2.0', updatedAt: new Date().toISOString(), rules: clone(DEFAULT_RULES), catalog: clone(DEFAULT_CATALOG) };
  syncItemsWithConfig(); saveConfig(); closeResetConfirmModal(); renderSettingsModal(); renderAll();
  showToast('已恢復所有價目表與紅線規則為出廠預設值', 'info');
}

// Summary Modal
function getDefaultCostNote() {
  return ctx.state.stage === 'v2' ? (ctx.state.costNoteV2 ?? '已依委外廠商確切報價計算') : (ctx.state.costNoteV1 ?? '此為名目費用，最終將依實際費用計算');
}
function openSummaryModal() {
  const objInput = document.getElementById('summary-objective');
  const noteInput = document.getElementById('summary-cost-note');
  const stagePill = document.getElementById('summary-stage-pill');
  if (objInput) objInput.value = ctx.state.objective ?? '增加WeMo廣告營收';
  if (noteInput) noteInput.value = getDefaultCostNote();
  if (stagePill) stagePill.textContent = ctx.state.stage === 'v2' ? 'V2 確切成本' : 'V1 初估';
  document.getElementById('summary-agency-options')?.classList.toggle('hidden', true);
  renderSummaryBonusChips(); regenerateSummaryText();
  const m = document.getElementById('modal-project-summary'); if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}
function closeSummaryModal() { const m = document.getElementById('modal-project-summary'); if (m) { m.classList.add('hidden'); m.classList.remove('flex'); } }
function renderSummaryBonusChips() {
  const c = document.getElementById('summary-bonus-chips'); if (!c) return;
  const active = ctx.state.items.map((item, idx) => ({ item, idx })).filter(x => Number(x.item.qty) > 0);
  c.innerHTML = active.length === 0 ? `<span class="text-slate-400">尚未輸入任何版位數量</span>` : active.map(({ item, idx }) => `<button onclick="toggleItemBonus(${idx})" class="px-2.5 py-1 rounded-lg border text-xs font-medium transition ${item.isBonus ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-300'}">${item.isBonus ? '✓ ' : ''}${escapeHtml(item.name)}${item.isBonus ? '（贈）' : ''}</button>`).join('');
}
function toggleItemBonus(idx) { if (!ctx.state.items[idx]) return; ctx.state.items[idx].isBonus = !ctx.state.items[idx].isBonus; markDirty(); renderSummaryBonusChips(); regenerateSummaryText(); }
function updateSummaryObjective(val) { ctx.state.objective = val; markDirty(); regenerateSummaryText(); }
function updateSummaryCostNote(val) { if (ctx.state.stage === 'v2') ctx.state.costNoteV2 = val; else ctx.state.costNoteV1 = val; markDirty(); regenerateSummaryText(); }
function setSummaryAgencyRevType(type) { ctx.summaryAgencyRevType = type; regenerateSummaryText(); }
function regenerateSummaryText() {
  const ta = document.getElementById('summary-output-textarea'); if (!ta) return;
  const state = ctx.state;
  const calc = calculateTotals();
  const activeItems = calc.itemResults.filter(r => r.qty > 0);
  const revLabel = `專案總營收（租金含稅）： $${fmt(calc.projectPriceTaxed)}（含稅）｜ 保證金 $${fmt(calc.totalDeposit)}`;
  const listLines = activeItems.length > 0 ? activeItems.map(r => `${r.item.name}${r.item.isBonus ? '（贈）' : ''}：${(r.item.isOnline && r.dur > 1) ? `${fmt(r.qty)} ${r.item.unitQty || '式'} × ${r.dur} ${r.item.unitTime || '期'} × $${fmt(r.listPrice)}` : `${fmt(r.qty)} ${r.item.unitQty || '式'} × $${fmt(r.listPrice)}`} = $${fmt(r.listSubtotal)}`) : ['（尚未輸入租賃項目數量）'];
  const costLines = activeItems.length > 0 ? activeItems.map(r => `${r.item.name}${r.item.isBonus ? '(贈)' : ''} ：$${fmt(r.intCostSubtotal)}`) : ['（尚未輸入租賃項目數量）'];
  const revBase = calc.projectPrice;
  ta.value = [`專案名稱：${(state.projectName || '未命名專案').trim()}`, `專案細節：`, `專案目的 Objective 說明：${(state.objective || '增加WeMo廣告營收').trim()}`, `預計成效(ROI)及單位成本說明：`, revLabel, `租賃項目牌價總計：$${fmt(calc.totalListPrice)}（未稅），明細如下：`, ...listLines, ``, `廣告製作成本：$${fmt(calc.totalIntCost)} (${getDefaultCostNote().trim()})`, ...costLines, ``, `毛利：$${fmt(revBase)}(${'未稅'})-$${fmt(calc.totalIntCost)}=$${fmt(calc.wemoGp)}`, `毛利率：$${fmt(calc.wemoGp)}/$${fmt(revBase)}=${Number((calc.wemoMargin || 0).toFixed(1))}%`, ``, `時程起訖： ${state.startDate || '待定'} to ${state.endDate || '待定'}`].join('\n');
}
function copySummaryText() {
  const ta = document.getElementById('summary-output-textarea'); if (!ta || !ta.value.trim()) return;
  ta.focus(); ta.select();
  try { document.execCommand('copy'); showToast('已複製專案摘要文案到剪貼簿！', 'success'); } catch { showToast('請手動按 Ctrl+C 複製', 'info'); }
}

// =============================================================================
// MASTER RENDERING ENGINE
// =============================================================================
export function renderAll(options = {}) {
  const state = ctx.state;
  const calc = calculateTotals();

  const setIfNotActive = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v || ''; };
  setIfNotActive('meta-project', state.projectName);
  setIfNotActive('meta-client', state.clientName);
  setIfNotActive('meta-notes', state.notes);
  setIfNotActive('meta-pickup', state.pickupLocation);
  setIfNotActive('meta-deposit-per-bike', state.depositPerBike);
  const elStatus = document.getElementById('meta-status'); if (elStatus) elStatus.value = state.status || '初估討論中';
  const elStart = document.getElementById('meta-start'); if (elStart) elStart.value = state.startDate || '';
  const elEnd = document.getElementById('meta-end'); if (elEnd) elEnd.value = state.endDate || '';
  updateHeaderStatusBar();
  renderPlatformSwitcherBar();
  applyThemeAVisuals();
  renderBundleCodeField();

  const btnDirect = document.getElementById('btn-mode-direct');
  const btnAgency = document.getElementById('btn-mode-agency');
  if (btnDirect && btnAgency) {
    btnDirect.className = state.mode === 'short' ? 'px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg bg-white text-emerald-700 shadow-sm transition' : 'px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition';
    btnAgency.className = state.mode === 'long' ? 'px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg bg-white text-indigo-700 shadow-sm transition' : 'px-3.5 py-1.5 text-xs sm:text-sm font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition';
  }

  const v1Ctrl = document.getElementById('stage-v1-controls');
  const v2Ctrl = document.getElementById('stage-v2-controls');
  const v2Panel = document.getElementById('v2-comparison-panel');
  const costLockBadge = document.getElementById('cost-lock-badge');
  if (v1Ctrl && v2Ctrl && v2Panel) {
    const isV2 = state.stage === 'v2';
    v1Ctrl.classList.toggle('hidden', isV2); v1Ctrl.classList.toggle('flex', !isV2);
    v2Ctrl.classList.toggle('hidden', !isV2); v2Ctrl.classList.toggle('flex', isV2);
    v2Panel.classList.toggle('hidden', !isV2);
    if (costLockBadge) {
      costLockBadge.textContent = !isV2 ? '🔒 階段 1 鎖定參數預估成本' : (state.v2Finalized ? '🔒 階段 2 最終定案成本已鎖定' : '🔓 階段 2 報價蒐集中（支援分批上傳累加）');
    }
    if (isV2) renderV2Comparison(calc);
  }

  const isInt = state.activeTab === 'internal';
  document.getElementById('view-internal')?.classList.toggle('hidden', !isInt);
  document.getElementById('view-external')?.classList.toggle('hidden', isInt);
  const tabInt = document.getElementById('tab-internal');
  const tabExt = document.getElementById('tab-external');
  if (tabInt && tabExt) {
    tabInt.className = isInt ? 'px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 border-emerald-600 text-emerald-700 bg-white rounded-t-lg' : 'px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 border-transparent text-slate-500 hover:text-slate-800 rounded-t-lg';
    tabExt.className = !isInt ? 'px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 border-emerald-600 text-emerald-700 bg-white rounded-t-lg' : 'px-4 sm:px-5 py-3 text-sm font-semibold border-b-2 border-transparent text-slate-500 hover:text-slate-800 rounded-t-lg';
  }

  setIfNotActive('input-target-margin', state.targetMargin);
  setIfNotActive('input-manual-price', calc.projectPriceTaxed);
  const hint = document.getElementById('manual-price-untaxed-hint'); if (hint) hint.textContent = `未稅換算：$${fmt(calc.projectPrice)}`;
  const isAuto = state.pricingMode === 'auto';
  const btnAuto = document.getElementById('btn-pricing-auto'), btnManual = document.getElementById('btn-pricing-manual');
  if (btnAuto && btnManual) {
    btnAuto.className = isAuto ? 'px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white text-emerald-700 shadow-sm' : 'px-3.5 py-1.5 text-xs font-semibold rounded-lg text-slate-600';
    btnManual.className = !isAuto ? 'px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-white text-emerald-700 shadow-sm' : 'px-3.5 py-1.5 text-xs font-semibold rounded-lg text-slate-600';
  }
  document.getElementById('control-agency-params')?.classList.toggle('hidden', true);
  document.getElementById('agency-breakdown-section')?.classList.add('hidden');
  document.querySelectorAll('.agency-col').forEach(c => c.classList.toggle('hidden', true));
  if (state.mode === 'long') {
    
    
    
    const netInfo = document.getElementById('agency-net-rate-info');
    
  }

  renderAlerts(calc);
  renderKPICards(calc);
  renderProjectAttachmentsBar();
  renderMileageFormulaBar();
  if (options.skipTableRebuild) syncCatalogTableInPlace(calc); else renderCatalogTable(calc);
  
  if (state.activeTab === 'external') renderExternalDocument(calc);
}

function renderAlerts(calc) {
  const area = document.getElementById('alert-area'); if (!area) return;
  const alerts = [];
  if (false) alerts.push(`<div class="p-3.5 rounded-xl bg-rose-50 border border-rose-300 text-rose-800 text-xs">🚫 <strong>觸發「不能賣」紅線：</strong>最低不可虧損門檻為 <strong>$${fmt(Math.ceil(calc.pMin))}</strong>。</div>`);
  if (false && ctx.state.pricingMode === 'auto') alerts.push(`<div class="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs">⚠️ <strong>已自動拉升至不虧損底價：</strong>$${fmt(Math.ceil(calc.pMin))}。</div>`);
  if (calc.isLowDiscount) alerts.push(`<div class="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs">📉 <strong>低於折數紅線警示：</strong>目前為 <strong>${formatDiscountZh(calc.discountRatio)}</strong>（最低紅線 ${calc.minDiscountRule} 折）。</div>`);
  if (calc.isLowMargin) alerts.push(`<div class="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs">🔻 <strong>低於毛利率紅線警示：</strong>目前為 <strong>${fmtDec(calc.wemoMargin, 1)}%</strong>（最低紅線 ${calc.minMarginRule}%）。</div>`);
  area.innerHTML = alerts.join('');
}

function renderKPICards(calc) {
  const c = document.getElementById('kpi-cards'); if (!c) return;
  const taxPct = Math.round(calc.taxRate * 100);
  const discText = calc.discountRatio !== null ? `${formatDiscountZh(calc.discountRatio)}（牌價 $${fmt(calc.totalListPrice)}）` : '尚未輸入數量';
  c.innerHTML = `
    <div class="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm tabular-nums">
      <div class="text-xs text-slate-500">建議對外租金價（含稅 ${taxPct}%）</div>
      <div class="text-2xl font-extrabold text-slate-900 mt-1">$${fmt(calc.projectPriceTaxed)}</div>
      <div class="text-[11px] text-slate-500 mt-1">未稅 $${fmt(calc.projectPrice)} ｜ ${discText}</div>
    </div>
    <div class="bg-white rounded-2xl border border-amber-200 p-4 shadow-sm tabular-nums">
      <div class="text-xs font-semibold text-amber-800">🏢 WeMo 內部成本（含稅 ${taxPct}%）</div>
      <div class="text-2xl font-extrabold text-amber-700 mt-1">$${fmt(calc.totalOwnInternalCostTaxed)}</div>
      <div class="text-[11px] text-slate-500 mt-1">未稅 $${fmt(calc.totalOwnInternalCost)}（佔車 ${fmt(calc.totalVehicles)} 台・折舊/能源/整備）</div>
    </div>
    <div class="bg-white rounded-2xl border border-rose-200 p-4 shadow-sm tabular-nums">
      <div class="text-xs font-semibold text-rose-700">💸 委外廠商實支（含稅 ${taxPct}%）</div>
      <div class="text-2xl font-extrabold text-rose-600 mt-1">$${fmt(calc.totalExternalVendorCostTaxed)}</div>
      <div class="text-[11px] text-slate-500 mt-1">未稅 $${fmt(calc.totalExternalVendorCost)} ｜ 現金留存 $${fmt(calc.netCashRetentionTaxed)}</div>
    </div>
    <div class="bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-200 p-4 shadow-sm tabular-nums">
      <div class="text-xs font-semibold text-emerald-800">WeMo 實際毛利 / 毛利率</div>
      <div class="text-2xl font-extrabold ${calc.isLowMargin ? 'text-rose-600' : 'text-emerald-700'} mt-1">$${fmt(calc.wemoGp)}</div>
      <div class="text-xs font-bold ${calc.isLowMargin ? 'text-rose-600' : 'text-emerald-700'} mt-1">毛利率：${fmtDec(calc.wemoMargin, 1)}% ｜ 押金 $${fmt(calc.totalDeposit)}</div>
    </div>
  `;
}

function renderV2Comparison(calc) {
  const state = ctx.state;
  const isFinal = Boolean(state.v2Finalized);
  const quotes = Array.isArray(state.vendorQuotes) ? state.vendorQuotes : [];
  const countBadge = document.getElementById('v2-quotes-count-badge'); if (countBadge) countBadge.textContent = `${quotes.length} 筆`;
  const statusPill = document.getElementById('v2-final-status-pill');
  if (statusPill) statusPill.textContent = isFinal ? `✅ 最終定案已鎖定（共 ${quotes.length} 筆報價）` : `⏳ 報價蒐集中（已登錄 ${quotes.length} 筆）`;
  ['btn-v2-ai-upload', 'btn-v2-manual-add', 'btn-v2-reset-overrides', 'btn-v2-finalize'].forEach(id => document.getElementById(id)?.classList.toggle('hidden', isFinal));
  document.getElementById('btn-v2-unlock')?.classList.toggle('hidden', !isFinal);

  const listEl = document.getElementById('v2-vendor-quotes-list');
  if (listEl) {
    listEl.innerHTML = quotes.length === 0
      ? `<div class="py-4 px-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 text-center text-slate-500">尚未登錄任何委外廠商報價單。</div>`
      : `<div class="overflow-x-auto border border-slate-200 rounded-xl"><table class="w-full text-left border-collapse text-xs tabular-nums"><thead class="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-500"><tr><th class="py-2 px-2.5">批次</th><th class="py-2 px-2.5">匯款廠商 / 品名</th><th class="py-2 px-2.5">對應版位</th><th class="py-2 px-2.5 text-right">總報價(含稅)</th><th class="py-2 px-2.5 text-right">換算單價</th><th class="py-2 px-2.5 text-right">操作</th></tr></thead><tbody class="divide-y divide-slate-100">${quotes.map((q, i) => {
          const item = state.items.find(it => it.id === q.matchedItemId);
          const effQty = Math.max(1, Number(item?.qty) || Number(q.calcQty) || 1);
          const unitCost = Number((Number(q.totalAmount) / effQty).toFixed(3));
          return `<tr><td class="py-2 px-2.5 font-bold text-slate-500">#${i + 1}</td><td class="py-2 px-2.5"><div class="font-bold text-slate-900">${escapeHtml(q.itemName)}</div><div class="text-[11px] text-slate-500">${escapeHtml(q.vendorName || '')} ${q.sourceFileId ? `<button onclick="openFileViewer('${q.sourceFileId}', '${escapeHtml(q.sourceName)}')" class="text-blue-600 underline ml-1">🔗 ${escapeHtml(q.sourceName)}</button>` : ''}</div></td><td class="py-2 px-2.5">${escapeHtml(item?.name || '未知版位')}</td><td class="py-2 px-2.5 text-right font-extrabold text-indigo-900">$${fmt(q.totalAmount)}</td><td class="py-2 px-2.5 text-right font-bold text-emerald-700">$${fmtUnit(unitCost)}</td><td class="py-2 px-2.5 text-right whitespace-nowrap"><button onclick="copyVendorQuoteCommeetNote('${q.id}')" class="px-2 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold mr-1">📋 請款事由</button>${!isFinal ? `<button onclick="removeVendorQuote('${q.id}')" class="px-2 py-1 rounded bg-rose-50 text-rose-600 font-semibold">移除</button>` : ''}</td></tr>`;
        }).join('')}</tbody></table></div>`;
  }

  const grid = document.getElementById('v2-diff-grid');
  if (!grid || !state.v1Snapshot) return;
  const v1 = state.v1Snapshot;
  grid.innerHTML = `
    <div class="bg-white rounded-xl border border-blue-200 p-3"><div class="text-[11px] text-slate-500">內部成本（V1 → V2）</div><div class="text-sm font-bold text-slate-900 mt-1">$${fmt(v1.totalIntCost)} → $${fmt(calc.totalIntCost)}</div></div>
    <div class="bg-white rounded-xl border border-blue-200 p-3"><div class="text-[11px] text-slate-500">對外專案價（V1 → V2）</div><div class="text-sm font-bold text-slate-900 mt-1">$${fmt(v1.projectPrice)} → $${fmt(calc.projectPrice)}</div></div>
    <div class="bg-white rounded-xl border border-blue-200 p-3"><div class="text-[11px] text-slate-500">WeMo 實賺毛利（V1 → V2）</div><div class="text-sm font-bold text-slate-900 mt-1">$${fmt(v1.wemoGp)} → $${fmt(calc.wemoGp)}</div></div>
    <div class="bg-white rounded-xl border border-blue-200 p-3"><div class="text-[11px] text-slate-500">WeMo 毛利率（V1 → V2）</div><div class="text-sm font-bold text-slate-900 mt-1">${fmtDec(v1.wemoMargin, 1)}% → ${fmtDec(calc.wemoMargin, 1)}%</div></div>
  `;
}

function renderCatalogTable(calc) {
  const tbody = document.getElementById('catalog-tbody');
  if (!tbody) return;
  const isAgency = ctx.state.mode === 'long';
  const isV2 = ctx.state.stage === 'v2';
  const isV2Editable = isV2 && !ctx.state.v2Finalized;

  tbody.innerHTML = calc.itemResults.map((r, idx) => {
    const { item, qty, dur, listPrice, listSubtotal, baseIntProdUnit, baseIntLaborUnit, baseExtProdUnit, intProdUnit, intLaborUnit, intCostSubtotal, extProdUnit, extCostSubtotal } = r;
    const v2InputCls = 'bg-blue-50/60 border-blue-300 focus:ring-blue-500 text-blue-900 font-bold';
    const lockedCls = isV2 ? 'bg-emerald-50/80 border-emerald-300 text-emerald-900 font-bold' : 'bg-slate-100/80 border-slate-200/80 text-slate-600';

    const intProdCell = isV2Editable
      ? `<input data-field="customIntProd" type="number" min="0" step="0.001" value="${item.customIntProd ?? baseIntProdUnit}" class="w-full min-w-[100px] px-2 py-1.5 rounded-lg border text-right outline-none focus:ring-2 tabular-nums ${v2InputCls}" oninput="updateItemField(${idx}, 'customIntProd', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'customIntProd', this)" />`
      : `<div data-cell="intProdUnit" class="w-full min-w-[100px] px-2 py-1.5 rounded-lg border text-right tabular-nums select-none cursor-not-allowed ${lockedCls}">$${fmtUnit(isV2 ? intProdUnit : baseIntProdUnit)}</div>`;

    const intLaborCell = isV2Editable
      ? `<input data-field="customIntLabor" type="number" min="0" step="0.001" value="${item.customIntLabor ?? baseIntLaborUnit}" class="w-full min-w-[88px] px-2 py-1.5 rounded-lg border text-right outline-none focus:ring-2 tabular-nums ${v2InputCls}" oninput="updateItemField(${idx}, 'customIntLabor', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'customIntLabor', this)" />`
      : `<div data-cell="intLaborUnit" class="w-full min-w-[88px] px-2 py-1.5 rounded-lg border text-right tabular-nums select-none cursor-not-allowed ${lockedCls}">$${fmtUnit(isV2 ? intLaborUnit : baseIntLaborUnit)}</div>`;

    const extProdCell = isV2Editable
      ? `<input data-field="customExtProd" type="number" min="0" step="1" value="${item.customExtProd ?? baseExtProdUnit}" class="w-full min-w-[108px] px-2 py-1.5 rounded-lg border text-right outline-none focus:ring-2 tabular-nums ${v2InputCls}" oninput="updateItemField(${idx}, 'customExtProd', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'customExtProd', this)" />`
      : `<div data-cell="extProdUnit" class="w-full min-w-[108px] px-2 py-1.5 rounded-lg border text-right tabular-nums select-none cursor-not-allowed ${lockedCls}">$${fmtUnit(isV2 ? extProdUnit : baseExtProdUnit)}</div>`;

    return `
      <tr data-row-idx="${idx}" class="${qty > 0 ? 'bg-emerald-50/25' : 'hover:bg-slate-50/70'} transition">
        <td class="py-2.5 px-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-md text-[11px] font-medium ${item.isOnline ? 'bg-sky-50 text-sky-700' : 'bg-slate-100 text-slate-700'}">${escapeHtml(item.category)}</span></td>
        <td class="py-2.5 px-3 font-medium text-slate-900">${escapeHtml(item.name)}${item.costType === 'tiered' ? '<span class="ml-1 px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-800">階梯</span>' : ''}</td>
        <td class="py-2 px-2 text-right"><input data-field="qty" type="number" min="0" value="${qty}" class="w-full min-w-[92px] px-2.5 py-1.5 rounded-lg border ${qty > 0 ? 'border-emerald-400 bg-white font-bold text-emerald-800' : 'border-slate-200 bg-white text-slate-600'} text-right outline-none focus:ring-2 focus:ring-emerald-500 tabular-nums" oninput="updateItemField(${idx}, 'qty', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'qty', this)" /></td>
        <td class="py-2 px-2 text-right"><input data-field="duration" type="number" min="1" value="${dur}" class="w-full min-w-[68px] px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-right outline-none focus:ring-2 focus:ring-emerald-500 tabular-nums" oninput="updateItemField(${idx}, 'duration', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'duration', this)" /></td>
        <td class="py-2.5 px-2 text-center text-slate-500 whitespace-nowrap">${escapeHtml(item.unit)}</td>
        <td class="py-2 px-2 text-right"><input data-field="listPrice" type="number" min="0" value="${listPrice}" class="w-full min-w-[116px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-right font-medium outline-none focus:ring-2 focus:ring-emerald-500 tabular-nums" oninput="updateItemField(${idx}, 'listPrice', this.value)" onblur="normalizeItemInputOnBlur(${idx}, 'listPrice', this)" /></td>
        <td data-cell="listSubtotal" class="py-2.5 px-3 text-right font-semibold whitespace-nowrap ${listSubtotal > 0 ? 'text-slate-900' : 'text-slate-400'}">$${fmt(listSubtotal)}</td>
        <td class="py-2 px-2 text-right bg-amber-50/30">${intProdCell}</td>
        <td class="py-2 px-2 text-right bg-amber-50/30">${intLaborCell}</td>
        <td data-cell="intCostSubtotal" class="py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-amber-50/30 ${intCostSubtotal > 0 ? 'text-amber-900' : 'text-slate-400'}">$${fmt(intCostSubtotal)}</td>
        <td class="agency-col ${isAgency ? '' : 'hidden'} py-2 px-2 text-right bg-indigo-50/30">${extProdCell}</td>
        <td data-cell="extCostSubtotal" class="agency-col ${isAgency ? '' : 'hidden'} py-2.5 px-3 text-right font-semibold whitespace-nowrap bg-indigo-50/30 ${extCostSubtotal > 0 ? 'text-indigo-900' : 'text-slate-400'}">${extCostSubtotal > 0 ? '$' + fmt(extCostSubtotal) : '內含'}</td>
        <td class="py-2 px-2 text-center">${item.isCustomItem ? `<button onclick="removeCustomItem(${idx})" class="text-slate-400 hover:text-rose-600 font-bold text-sm">&times;</button>` : ''}</td>
      </tr>
    `;
  }).join('');
  renderCatalogTableFooter(calc);
}

function renderCatalogTableFooter(calc) {
  const tfoot = document.getElementById('catalog-tfoot'); if (!tfoot) return;
  const isAgency = ctx.state.mode === 'long';
  tfoot.innerHTML = `<tr><td colspan="6" class="py-3 px-3 text-right text-slate-600">總計（未稅 NT$）</td><td class="py-3 px-3 text-right text-slate-900">$${fmt(calc.totalListPrice)}</td><td colspan="2" class="py-3 px-2 bg-amber-50/60"></td><td class="py-3 px-3 text-right text-amber-900 bg-amber-50/60">$${fmt(calc.totalIntCost)}</td><td class="agency-col ${isAgency ? '' : 'hidden'} py-3 px-2 bg-indigo-50/60"></td><td class="agency-col ${isAgency ? '' : 'hidden'} py-3 px-3 text-right text-indigo-900 bg-indigo-50/60">$${fmt(calc.totalExtCost)}</td><td></td></tr>`;
}

function syncCatalogTableInPlace(calc) {
  const tbody = document.getElementById('catalog-tbody'); if (!tbody) return;
  const rows = tbody.querySelectorAll('tr[data-row-idx]');
  if (rows.length !== calc.itemResults.length) { renderCatalogTable(calc); return; }
  calc.itemResults.forEach((r, idx) => {
    const tr = rows[idx]; if (!tr) return;
    tr.className = `${r.qty > 0 ? 'bg-emerald-50/25' : 'hover:bg-slate-50/70'} transition`;
    const listCell = tr.querySelector('[data-cell="listSubtotal"]'); if (listCell) listCell.textContent = `$${fmt(r.listSubtotal)}`;
    const intCell = tr.querySelector('[data-cell="intCostSubtotal"]'); if (intCell) intCell.textContent = `$${fmt(r.intCostSubtotal)}`;
    const extCell = tr.querySelector('[data-cell="extCostSubtotal"]'); if (extCell) extCell.textContent = r.extCostSubtotal > 0 ? `$${fmt(r.extCostSubtotal)}` : '內含';
    const ipLocked = tr.querySelector('[data-cell="intProdUnit"]'); if (ipLocked) ipLocked.textContent = `$${fmtUnit(ctx.state.stage === 'v2' ? r.intProdUnit : r.baseIntProdUnit)}`;
  });
  renderCatalogTableFooter(calc);
}

function renderAgencyBreakdown() {}

function renderExternalDocument(calc) {
  const docEl = document.getElementById('external-document'); if (!docEl) return;
  const activeItems = calc.itemResults.filter(r => r.qty > 0);
  const rowsHtml = activeItems.length === 0
    ? `<tr><td colspan="8" class="py-10 text-center text-slate-400">尚未選擇任何租賃項目與台數。</td></tr>`
    : activeItems.map((r, idx) => `<tr class="border-b border-slate-100"><td class="py-3 px-3 text-center text-slate-500">${idx + 1}</td><td class="py-3 px-3">${escapeHtml(r.item.category)}</td><td class="py-3 px-3 font-semibold">${escapeHtml(r.item.name)}</td><td class="py-3 px-3 text-right">${fmt(r.qty)}</td><td class="py-3 px-3 text-right">${r.dur}</td><td class="py-3 px-3 text-center">${escapeHtml(r.item.unit)}</td><td class="py-3 px-3 text-right">$${fmt(r.listPrice)}</td><td class="py-3 px-3 text-right font-semibold">$${fmt(r.listSubtotal)}</td></tr>`).join('');
  const termsHtml = String(ctx.state.rentalTerms || '').split('\n').filter(Boolean).map(l => `<div class="leading-relaxed">${escapeHtml(l)}</div>`).join('');

  docEl.innerHTML = `
    <div class="flex flex-wrap items-start justify-between gap-4 pb-6 border-b-2 border-slate-900">
      <div>
        <div class="text-emerald-700 font-bold text-sm">WeMo Scooter 威摩科技股份有限公司</div>
        <h2 class="text-2xl font-extrabold text-slate-900 mt-1">企業租車專案報價單（${ctx.state.mode === 'long' ? '企業長租方案' : '活動短租方案'}）</h2>
        <p class="text-xs text-slate-500 mt-1">報價日期：${new Date().toLocaleDateString('zh-TW')}</p>
      </div>
      <div class="text-xs text-right space-y-1">
        <div>專案名稱：<strong>${escapeHtml(ctx.state.projectName)}</strong></div>
        <div>承租企業：<strong>${escapeHtml(ctx.state.clientName || '—')}</strong></div>
        <div>租賃期間：<strong>${escapeHtml(ctx.state.startDate)} ~ ${escapeHtml(ctx.state.endDate)}</strong></div>
        ${ctx.state.pickupLocation ? `<div>取還車地點：<strong>${escapeHtml(ctx.state.pickupLocation)}</strong></div>` : ''}
      </div>
    </div>
    <div class="mt-6 overflow-x-auto">
      <table class="w-full text-xs text-left border-collapse tabular-nums">
        <thead><tr class="bg-slate-100 border-y border-slate-300 font-semibold"><th class="py-2.5 px-3 text-center">項次</th><th class="py-2.5 px-3">類別</th><th class="py-2.5 px-3">項目</th><th class="py-2.5 px-3 text-right">數量</th><th class="py-2.5 px-3 text-right">租期</th><th class="py-2.5 px-3 text-center">單位</th><th class="py-2.5 px-3 text-right">牌價</th><th class="py-2.5 px-3 text-right">小計</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    <div class="mt-6 flex justify-end">
      <div class="w-full sm:w-96 bg-slate-50 rounded-xl border border-slate-200 p-4 space-y-2 text-xs tabular-nums">
        <div class="flex justify-between"><span>牌價總計（未稅）</span><span>$${fmt(calc.totalListPrice)}</span></div>
        <div class="flex justify-between font-bold text-sm pt-1 border-t border-slate-200"><span>租金優惠價（未稅）</span><span>$${fmt(calc.projectPrice)}</span></div>
        <div class="flex justify-between font-extrabold text-emerald-700 text-base pt-2 border-t border-slate-300"><span>租金總計（含稅 ${Math.round(calc.taxRate * 100)}%）</span><span>NT$ ${fmt(calc.projectPriceTaxed)}</span></div>
        <div class="flex justify-between text-slate-700 pt-2 border-t border-dashed border-slate-300"><span>保證金 / 押金（還車點交無息退還）</span><span class="font-bold">NT$ ${fmt(calc.totalDeposit)}</span></div>
        <div class="flex justify-between font-black text-slate-900 text-sm pt-1"><span>客戶應付總額（租金含稅 ＋ 押金）</span><span>NT$ ${fmt(calc.grandTotalWithDeposit)}</span></div>
      </div>
    </div>
    <div class="mt-6 bg-slate-50 rounded-xl border border-slate-200 p-4 text-xs text-slate-600 space-y-1 print-break-inside-avoid">
      <div class="font-bold text-slate-900 mb-1">📌 租賃注意事項與違約賠償規範</div>
      ${termsHtml}
    </div>
  `;
}

// =============================================================================
// REGISTER HOOKS, EXPOSE TO WINDOW & BOOTSTRAP
// =============================================================================
ctx.renderAll = renderAll;
ctx.updateAiRouteBadge = updateAiRouteBadge;

Object.assign(window, {
  renderAll, navigateToPlatform, updateMileageFormula,
  openCloudSyncModal, closeCloudSyncModal, saveAndTestGasUrl, syncFromGoogleSheet, disconnectGasUrl, copyGasScriptCode, submitTeamPasscode,
  openUpdateGuideModal, closeUpdateGuideModal,
  openProjectLibrary, closeProjectLibrary, renderProjectLibrary,
  saveCurrentProject, requestNewProject, openProjectForEdit,
  updateSavedProjectStatus, duplicateSavedProject, requestDeleteProject,
  exportAllProjectsJSON, importAllProjectsJSON, exportFilteredProjectsCSV, clearProjectLibraryDateFilter,
  openSettingsModal, closeSettingsModal, updateRule, addNewCatalogItem, updateCatalogField, deleteCatalogItem,
  openTierModal, closeTierModal, addTierRow, removeTierRow, updateTierRow, saveTierModal,
  exportConfigJSON, importConfigJSON, openResetConfirmModal, closeResetConfirmModal, executeFactoryReset,
  openAddItemModal, closeAddItemModal, confirmAddItem,
  closeConfirmActionModal, executeConfirmAction, executeExceptionConfirmAction, executeSaveThenConfirmAction,
  updateMeta, setMode, setActiveTab, setPricingMode, updateTargetMargin, updateManualPrice, applyQuickDiscount, updateAgencyParam,
  updateItemField, normalizeItemInputOnBlur, removeCustomItem,
  lockV1AndEnterV2, returnToV1, clearV2Overrides, setV2Strategy, finalizeV2Version, unlockV2Version, removeVendorQuote, copyVendorQuoteCommeetNote,
  openManualVendorQuoteModal, closeManualVendorQuoteModal, onManualVendorItemSelectChange, updateManualVendorPreview, confirmManualVendorQuote,
  openAiQuoteModal, closeAiQuoteModal, saveOptionalGeminiKey, handleAiQuoteDrop, handleAiQuoteInputChange, clearAiQuoteFile,
  appendAiQuoteHint, clearAiQuoteText, runAiQuoteExtraction, toggleAiTaxConversion, updateAiMatchField, liveUpdateAiMatchNumber, applyAiQuoteResults,
  openPafModal, closePafModal, handlePafDrop, handlePafInputChange, clearPafFile, setPafMode, generatePafFromWorkspace,
  runPafExtraction, updatePafField, updatePafPriceField, updatePafItemField, addPafItemRow, removePafItemRow, applyPafToMainWorkspace, downloadPafWordDoc,
  loadDirectExample, loadAgencyExample, exportInternalCSV, exportExternalCSV,
  openSummaryModal, closeSummaryModal, toggleItemBonus, updateSummaryObjective, updateSummaryCostNote, setSummaryAgencyRevType, regenerateSummaryText, copySummaryText,
  handleQuickAttachmentUpload, removeProjectAttachment, openFileViewer, closeFileViewer, toggleFileViewerZoom, downloadCurrentViewerFile,
  previewCurrentAiQuoteFile, previewCurrentPafFile,
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeFileViewer(); closeConfirmActionModal(); closeResetConfirmModal(); closeTierModal();
    closeAddItemModal(); closeManualVendorQuoteModal(); closeSummaryModal(); closeCloudSyncModal();
    closeUpdateGuideModal(); closeAiQuoteModal(); closePafModal(); closeSettingsModal(); closeProjectLibrary();
  }
});

document.addEventListener('paste', (e) => {
  const isQuoteOpen = !document.getElementById('modal-ai-quote-import')?.classList.contains('hidden');
  const isPafOpen = !document.getElementById('modal-paf-generator')?.classList.contains('hidden');
  if (!isQuoteOpen && !isPafOpen) return;
  for (const item of (e.clipboardData?.items || [])) {
    if (item.type?.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) { e.preventDefault(); if (isPafOpen) loadPafFile(file); else loadAiQuoteFile(file); break; }
    }
  }
});

applyUrlBundleParamIfPresent();
renderAll();
initCloudStorage();
