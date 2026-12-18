// =============================================================================
// js/state.js — 企業租車報價協作平台：全域常數、預設價目表、共用狀態 (ctx) 與工具函式
// =============================================================================


export const PLATFORM_LINKS = {
  voucher: 'https://bdwemo.github.io/wemovoucher/',
  ad: 'https://bdwemo.github.io/wemoadprice/',
  rental: 'https://bdwemo.github.io/wemorental/',
};

export const DEFAULT_GAS_WEBAPP_URL = '';
export const appId = typeof __app_id !== 'undefined' ? __app_id : 'wemo-rental-quotation';

export const LS_KEYS = {
  gasUrl: 'wemo_rental_gas_url_v1',
  projects: 'wemo_rental_projects_v1',
  config: 'wemo_rental_config_v1',
  geminiKey: 'wemo_gemini_key_v1',
  passcode: 'wemo_rental_passcode_v1',
};

export function lsGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function lsSet(key, val) {
  try { localStorage.setItem(key, val); } catch { /* ignore */ }
}
export function lsRemove(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

export const DEFAULT_RULES = {
  short: { defaultTargetMargin: 55.0, minDiscount: 7.0, minMargin: 40.0 },
  long:  { defaultTargetMargin: 45.0, minDiscount: 6.5, minMargin: 35.0 },
  split: { taxRate: 5, defaultDepositPerBike: 2000 },
};

// 預設企業租車價目表（intProd = 🏢 WeMo 內部成本；intLabor = 💸 委外廠商實支）
export const DEFAULT_CATALOG = [
  { id: 'short_bike', enabled: true, category: '車輛租賃', name: '活動短租車輛（含 50km 里程＋調度）', unitQty: '台', unitTime: '次', listPrice: 1500, costType: 'fixed', intProd: 340, intLabor: 400, isOnline: true, isVehicle: true, tiers: [] },
  { id: 'long_bike', enabled: true, category: '車輛租賃', name: '企業長租公務車（月租方案）', unitQty: '台', unitTime: '月', listPrice: 4500, costType: 'tiered', intProd: 1800, intLabor: 0, isOnline: true, isVehicle: true, tiers: [
    { minQty: 30, price: 1500 }, { minQty: 15, price: 1650 }, { minQty: 1, price: 1800 }
  ] },
  { id: 'backup_bike', enabled: true, category: '車輛租賃', name: '備用車支援機制', unitQty: '台', unitTime: '月', listPrice: 1500, costType: 'fixed', intProd: 600, intLabor: 0, isOnline: true, isVehicle: true, tiers: [] },
  { id: 'battery_swap', enabled: true, category: '能源資費', name: '電池能源／換電資費方案', unitQty: '台', unitTime: '月', listPrice: 1200, costType: 'fixed', intProd: 600, intLabor: 0, isOnline: true, isVehicle: false, tiers: [] },
  { id: 'tow_dispatch', enabled: true, category: '物流調度', name: '委外拖車／物流調度費（去程＋回程）', unitQty: '趟', unitTime: '次', listPrice: 6000, costType: 'fixed', intProd: 0, intLabor: 4500, isOnline: false, isVehicle: false, tiers: [] },
  { id: 'onsite_swap_labor', enabled: true, category: '現場人力', name: '活動現場駐點換電／點交外包人力', unitQty: '人', unitTime: '天', listPrice: 3500, costType: 'fixed', intProd: 0, intLabor: 2200, isOnline: true, isVehicle: false, tiers: [] },
  { id: 'internal_ops_labor', enabled: true, category: '內部維運', name: 'WeMo 內部維運調度與點交人力', unitQty: '人', unitTime: '次', listPrice: 2000, costType: 'fixed', intProd: 1000, intLabor: 0, isOnline: false, isVehicle: false, tiers: [] },
  { id: 'cargo_rack', enabled: true, category: '加購配備', name: '商用貨物架／外送箱架', unitQty: '組', unitTime: '次', listPrice: 1500, costType: 'fixed', intProd: 0, intLabor: 900, isOnline: false, isVehicle: false, tiers: [] },
  { id: 'extra_helmet', enabled: true, category: '加購配備', name: '加購安全帽／雨衣配件組', unitQty: '組', unitTime: '次', listPrice: 500, costType: 'fixed', intProd: 150, intLabor: 200, isOnline: false, isVehicle: false, tiers: [] },
  { id: 'event_sticker', enabled: true, category: '客製車貼', name: '活動專屬車體識別貼紙（印刷＋施工）', unitQty: '台', unitTime: '次', listPrice: 1200, costType: 'fixed', intProd: 0, intLabor: 650, isOnline: false, isVehicle: false, tiers: [] },
];

export const DEFAULT_RENTAL_TERMS = [
  '1. 保證金（押金）於車輛與隨車配件點交歸還、確認無重大車損及未繳罰單後，於 14 個工作日內無息全額退還。',
  '2. 逾時歸還計費：超過約定還車時間 1 小時以上未滿 4 小時，按日租金 50% 計收；超過 4 小時按 1 日租金計收。',
  '3. 配件遺失賠償標準：安全帽 $600/頂、行照補辦 $500/張、電池遺失依原廠定價賠償；租賃期間之交通違規罰單由承租方全額負擔。',
  '4. 車輛僅限承租方指派之合法領有普通重型機車駕照人員騎乘，嚴禁轉租或違法使用。',
].join('\n');

export const GAS_SCRIPT_SOURCE = [
  'var GEMINI_API_KEY = "";',
  'var DRIVE_FOLDER_NAME = "WeMo_企業租車報價平台_附件庫";',
  '',
  'function getGeminiApiKey() {',
  '  var propKey = PropertiesService.getScriptProperties().getProperty("GEMINI_API_KEY");',
  '  return String(propKey || GEMINI_API_KEY || "").trim();',
  '}',
  '',
  'function getTeamPassword() {',
  '  return String(PropertiesService.getScriptProperties().getProperty("TEAM_PASSWORD") || "").trim();',
  '}',
  '',
  'function isAuthorized(passcode) {',
  '  var pwd = getTeamPassword();',
  '  if (!pwd) return true;',
  '  return String(passcode || "").trim() === pwd;',
  '}',
  '',
  'function doGet(e) {',
  '  var action = (e && e.parameter && e.parameter.action) ? e.parameter.action : "getAll";',
  '  if (action === "getAll") {',
  '    var passcode = (e && e.parameter && e.parameter.passcode) ? e.parameter.passcode : "";',
  '    if (!isAuthorized(passcode)) return jsonResponse({ ok: true, authRequired: true });',
  '    return jsonResponse({ ok: true, authRequired: false, aiEnabled: Boolean(getGeminiApiKey()), driveEnabled: true, projects: readAllProjects(), settings: readSettings() });',
  '  }',
  '  return jsonResponse({ ok: false, error: "Unknown action" });',
  '}',
  '',
  'function doPost(e) {',
  '  var body = JSON.parse((e && e.postData && e.postData.contents) ? e.postData.contents : "{}");',
  '  if (body.action === "verifyPassword") return jsonResponse({ ok: true, valid: isAuthorized(body.passcode) });',
  '  if (!isAuthorized(body.passcode)) return jsonResponse({ ok: false, authRequired: true, error: "需要團隊通關密碼" });',
  '  if (body.action === "parseVendorQuote" && body.payload) return callGeminiProxy(body.payload);',
  '  if (body.action === "uploadFile" && body.base64) return handleUploadFile(body);',
  '  if (body.action === "getFile" && body.driveFileId) return handleGetFile(body.driveFileId);',
  '  var lock = LockService.getScriptLock();',
  '  lock.waitLock(15000);',
  '  try {',
  '    var action = body.action;',
  '    if (action === "saveProject" && body.project) { upsertProject(body.project); return jsonResponse({ ok: true }); }',
  '    if (action === "deleteProject" && body.id) { deleteProjectById(body.id); return jsonResponse({ ok: true }); }',
  '    if (action === "bulkImportProjects" && Array.isArray(body.projects)) { body.projects.forEach(function(p) { upsertProject(p); }); return jsonResponse({ ok: true, count: body.projects.length }); }',
  '    if (action === "saveSettings" && body.settings) { saveSettings(body.settings); return jsonResponse({ ok: true }); }',
  '    return jsonResponse({ ok: false, error: "Invalid action" });',
  '  } catch (err) {',
  '    return jsonResponse({ ok: false, error: String(err) });',
  '  } finally { lock.releaseLock(); }',
  '}',
  '',
  'function getOrCreateDriveFolder() {',
  '  var folders = DriveApp.getFoldersByName(DRIVE_FOLDER_NAME);',
  '  if (folders.hasNext()) return folders.next();',
  '  return DriveApp.createFolder(DRIVE_FOLDER_NAME);',
  '}',
  '',
  'function handleUploadFile(body) {',
  '  try {',
  '    var folder = getOrCreateDriveFolder();',
  '    var safeProj = String(body.projectName || "未命名租車專案").replace(/[\\\\/:*?"<>|]/g, "_").slice(0, 40);',
  '    var fileName = safeProj + "_" + String(body.name || "attachment");',
  '    var mimeType = String(body.mimeType || "application/octet-stream");',
  '    var blob = Utilities.newBlob(Utilities.base64Decode(body.base64), mimeType, fileName);',
  '    var file = folder.createFile(blob);',
  '    return jsonResponse({ ok: true, driveFileId: file.getId(), driveUrl: file.getUrl(), fileName: file.getName() });',
  '  } catch (err) { return jsonResponse({ ok: false, error: "雲端上傳失敗：" + String(err) }); }',
  '}',
  '',
  'function handleGetFile(driveFileId) {',
  '  try {',
  '    var file = DriveApp.getFileById(String(driveFileId));',
  '    var blob = file.getBlob();',
  '    return jsonResponse({ ok: true, name: file.getName(), mimeType: blob.getContentType(), base64: Utilities.base64Encode(blob.getBytes()) });',
  '  } catch (err) { return jsonResponse({ ok: false, error: "無法讀取雲端檔案：" + String(err) }); }',
  '}',
  '',
  'function callGeminiProxy(payload) {',
  '  var apiKey = getGeminiApiKey();',
  '  if (!apiKey) return jsonResponse({ ok: false, error: "試算表後端尚未設定 GEMINI_API_KEY" });',
  '  var url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=" + encodeURIComponent(apiKey);',
  '  var resp = UrlFetchApp.fetch(url, { method: "post", contentType: "application/json", payload: JSON.stringify(payload), muteHttpExceptions: true });',
  '  var code = resp.getResponseCode();',
  '  var text = resp.getContentText();',
  '  if (code >= 200 && code < 300) return jsonResponse({ ok: true, data: JSON.parse(text) });',
  '  return jsonResponse({ ok: false, error: "Gemini API 回應錯誤 (" + code + ")：" + text.slice(0, 200) });',
  '}',
  '',
  'function getOrCreateSheet(name, headers) {',
  '  var ss = SpreadsheetApp.getActiveSpreadsheet();',
  '  var sheet = ss.getSheetByName(name);',
  '  if (!sheet) { sheet = ss.insertSheet(name); sheet.appendRow(headers); sheet.setFrozenRows(1); }',
  '  return sheet;',
  '}',
  '',
  'function readAllProjects() {',
  '  var sheet = getOrCreateSheet("RentalProjects", ["id", "projectName", "clientName", "status", "mode", "stage", "totalVehicles", "projectPrice", "wemoMargin", "updatedAt", "payloadJson"]);',
  '  var data = sheet.getDataRange().getValues();',
  '  var list = [];',
  '  for (var i = 1; i < data.length; i++) { var raw = data[i][10]; if (!raw) continue; try { list.push(JSON.parse(raw)); } catch (err) {} }',
  '  list.sort(function(a, b) { return String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")); });',
  '  return list;',
  '}',
  '',
  'function upsertProject(proj) {',
  '  var sheet = getOrCreateSheet("RentalProjects", ["id", "projectName", "clientName", "status", "mode", "stage", "totalVehicles", "projectPrice", "wemoMargin", "updatedAt", "payloadJson"]);',
  '  var data = sheet.getDataRange().getValues();',
  '  var s = proj.summary || {};',
  '  var rowVals = [proj.id || "", proj.projectName || "", proj.clientName || "", proj.status || "", proj.mode || "", proj.stage || "", s.totalVehicles || 0, s.projectPrice || 0, s.wemoMargin || 0, proj.updatedAt || new Date().toISOString(), JSON.stringify(proj)];',
  '  for (var i = 1; i < data.length; i++) { if (String(data[i][0]) === String(proj.id)) { sheet.getRange(i + 1, 1, 1, rowVals.length).setValues([rowVals]); return; } }',
  '  sheet.appendRow(rowVals);',
  '}',
  '',
  'function deleteProjectById(id) {',
  '  var sheet = getOrCreateSheet("RentalProjects", ["id", "projectName", "clientName", "status", "mode", "stage", "totalVehicles", "projectPrice", "wemoMargin", "updatedAt", "payloadJson"]);',
  '  var data = sheet.getDataRange().getValues();',
  '  for (var i = data.length - 1; i >= 1; i--) { if (String(data[i][0]) === String(id)) { sheet.deleteRow(i + 1); return; } }',
  '}',
  '',
  'function readSettings() {',
  '  var sheet = getOrCreateSheet("RentalSettings", ["key", "updatedAt", "payloadJson"]);',
  '  var data = sheet.getDataRange().getValues();',
  '  for (var i = 1; i < data.length; i++) { if (String(data[i][0]) === "global" && data[i][2]) { try { return JSON.parse(data[i][2]); } catch (err) { return null; } } }',
  '  return null;',
  '}',
  '',
  'function saveSettings(settingsObj) {',
  '  var sheet = getOrCreateSheet("RentalSettings", ["key", "updatedAt", "payloadJson"]);',
  '  var data = sheet.getDataRange().getValues();',
  '  var rowVals = ["global", new Date().toISOString(), JSON.stringify(settingsObj)];',
  '  for (var i = 1; i < data.length; i++) { if (String(data[i][0]) === "global") { sheet.getRange(i + 1, 1, 1, rowVals.length).setValues([rowVals]); return; } }',
  '  sheet.appendRow(rowVals);',
  '}',
  '',
  'function jsonResponse(obj) {',
  '  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);',
  '}',
].join('\n');

export function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function getTieredProdCost(item, qty) {
  const q = Number(qty) || 0;
  const tiers = Array.isArray(item.tiers) ? [...item.tiers].sort((a, b) => b.minQty - a.minQty) : [];
  for (const t of tiers) {
    if (q >= Number(t.minQty)) return Number(t.price) || 0;
  }
  return tiers.length > 0 ? Number(tiers[tiers.length - 1].price) || 0 : Number(item.intProd) || 0;
}

export const ctx = {
  db: null,
  auth: null,
  currentUser: null,
  isCloudConnected: false,
  gasWebAppUrl: (DEFAULT_GAS_WEBAPP_URL || lsGet(LS_KEYS.gasUrl) || '').trim(),
  isGasConnected: false,
  isGasAiEnabled: false,
  lastSyncTime: null,
  savedProjects: [],
  isDirty: false,
  pendingConfirmCallback: null,
  pendingExceptionCallback: null,
  editingTierItemIndex: null,
  draftTiers: [],
  aiQuoteFileState: null,
  aiQuoteDraftMatches: [],
  pafFileState: null,
  pafData: null,
  localFileCache: new Map(),
  currentViewerFile: null,
  currentViewerBlobUrl: null,
  isViewerZoomed: false,
  appConfig: {
    version: '1.0',
    updatedAt: new Date().toISOString(),
    rules: clone(DEFAULT_RULES),
    catalog: clone(DEFAULT_CATALOG),
  },
  state: null,
  renderAll: () => {},
  updateAiRouteBadge: () => {},
};

export function createFreshItems() {
  return ctx.appConfig.catalog
    .filter(c => c.enabled !== false)
    .map(item => ({
      ...clone(item),
      unit: `${item.unitTime}/${item.unitQty}`,
      qty: 0,
      duration: 1,
      customIntProd: null,
      customIntLabor: null,
      customIntProdTotal: null,
      customIntLaborTotal: null,
      isBonus: false,
      isCustomItem: false,
    }));
}

export function syncItemsWithConfig() {
  const existingMap = new Map(ctx.state.items.map(i => [i.id, i]));
  const synced = ctx.appConfig.catalog
    .filter(c => c.enabled !== false)
    .map(cat => {
      const prev = existingMap.get(cat.id);
      return {
        ...clone(cat),
        unit: `${cat.unitTime}/${cat.unitQty}`,
        qty: prev ? prev.qty : 0,
        duration: prev ? prev.duration : 1,
        customIntProd: prev ? prev.customIntProd : null,
        customIntLabor: prev ? prev.customIntLabor : null,
        customIntProdTotal: prev ? (prev.customIntProdTotal ?? null) : null,
        customIntLaborTotal: prev ? (prev.customIntLaborTotal ?? null) : null,
        isBonus: prev ? Boolean(prev.isBonus) : false,
        isCustomItem: false,
      };
    });
  ctx.state.items.filter(i => i.isCustomItem).forEach(ci => synced.push(ci));
  ctx.state.items = synced;
}

export function createBlankState() {
  return {
    id: null,
    createdAt: null,
    updatedAt: null,
    projectName: '新企業租車專案',
    bundleCode: '',
    clientName: '',
    pickupLocation: '',
    depositPerBike: ctx.appConfig.rules.split.defaultDepositPerBike ?? 2000,
    mileageKm: 50,
    costPerKm: 6.8,
    dispatchPerBike: 400,
    depositCustomTotal: null,
    objective: '拓展 WeMo 企業租車專案營收與品牌合作',
    costNoteV1: '此為初估成本，最終將依還車與廠商發票結算',
    costNoteV2: '已依還車結算與委外廠商確切發票計算',
    status: '初估討論中',
    notes: '',
    rentalTerms: DEFAULT_RENTAL_TERMS,
    startDate: new Date().toISOString().split('T')[0],
    endDate: new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0],
    mode: 'short', // 'short' (活動短租) | 'long' (企業長租)
    stage: 'v1',
    v2Strategy: 'recalc',
    v2Finalized: false,
    v2FinalizedAt: null,
    vendorQuotes: [],
    attachments: [],
    activeTab: 'internal',
    pricingMode: 'manual',
    targetMargin: ctx.appConfig.rules.short.defaultTargetMargin,
    manualPrice: 0,
    manualPriceTaxed: null,
    items: createFreshItems(),
    v1Snapshot: null,
  };
}

ctx.state = createBlankState();

export const fmt = (n) => new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 }).format(Math.round(n || 0));
export const fmtDec = (n, d = 1) => new Intl.NumberFormat('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n || 0);
export const fmtUnit = (n) => {
  const num = Number(n) || 0;
  if (Math.abs(num - Math.round(num)) < 0.0005) return fmt(num);
  return new Intl.NumberFormat('zh-TW', { minimumFractionDigits: 0, maximumFractionDigits: 3 }).format(num);
};

export function formatDiscountZh(ratio) {
  if (ratio === null || !isFinite(ratio)) return '—';
  const pct = Math.round(ratio * 100);
  if (pct >= 100) return '原價 / 加價';
  if (pct <= 0) return '免費';
  if (pct % 10 === 0) return `${pct / 10} 折`;
  return `${(pct / 10).toFixed(1)} 折`;
}

export function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const colors = {
    success: 'bg-emerald-600 text-white',
    info: 'bg-slate-800 text-white',
    warning: 'bg-amber-500 text-white',
    error: 'bg-rose-600 text-white',
  };
  const el = document.createElement('div');
  el.className = `px-4 py-2.5 rounded-xl shadow-lg text-xs font-semibold flex items-center gap-2 transition-all transform translate-y-2 opacity-0 ${colors[type] || colors.info}`;
  el.textContent = message;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.remove('translate-y-2', 'opacity-0'));
  setTimeout(() => {
    el.classList.add('opacity-0', 'translate-y-2');
    setTimeout(() => el.remove(), 300);
  }, 2800);
}

export function markDirty() {
  ctx.isDirty = true;
  updateHeaderStatusBar();
}

export function updateHeaderStatusBar() {
  const state = ctx.state;
  const titleEl = document.getElementById('header-project-title');
  if (titleEl) titleEl.textContent = state.projectName || '未命名租車專案';

  const stageBadge = document.getElementById('header-stage-badge');
  if (stageBadge) {
    if (state.stage === 'v2' && state.v2Finalized) {
      stageBadge.textContent = '✅ V2 還車結算定案';
      stageBadge.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-300';
    } else if (state.stage === 'v2') {
      stageBadge.textContent = '⏳ V2 還車與發票結算中';
      stageBadge.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-50 text-blue-700 border border-blue-200';
    } else {
      stageBadge.textContent = 'V1 初估報價';
      stageBadge.className = 'inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200';
    }
  }

  const statusBadge = document.getElementById('header-status-badge');
  if (statusBadge) statusBadge.textContent = state.status || '初估討論中';

  const saveInd = document.getElementById('header-save-indicator');
  if (saveInd) {
    if (ctx.isDirty) {
      saveInd.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200';
      saveInd.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse"></span>未儲存變更`;
    } else if (state.id) {
      saveInd.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200';
      saveInd.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>已儲存`;
    } else {
      saveInd.className = 'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600';
      saveInd.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-slate-400"></span>尚未建立存檔`;
    }
  }
}
