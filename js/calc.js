// =============================================================================
// js/calc.js — 企業租車財務試算引擎（區分 WeMo 內部成本 vs 委外廠商實支）、押金與 CSV 匯出
// =============================================================================

import { ctx, getTieredProdCost, fmt, fmtDec, fmtUnit, showToast } from './state.js';

export function getItemMetrics(item) {
  const state = ctx.state;
  const qty = Math.max(0, Number(item.qty) || 0);
  const dur = Math.max(1, Number(item.duration) || 1);
  const listPrice = Math.max(0, Number(item.listPrice) || 0);
  const isV2 = state.stage === 'v2';
  // isOnline === true 代表依「數量 × 租期(天/月)」計費；false 代表「單次／按數量」計費
  const mult = item.isOnline ? (qty * dur) : qty;

  // intProd = 🏢 WeMo 內部成本單價；intLabor = 💸 委外廠商實支單價
  const baseIntProdUnit = item.costType === 'tiered' ? getTieredProdCost(item, qty) : Number(item.intProd) || 0;
  const baseIntLaborUnit = Number(item.intLabor) || 0;

  const hasExactProdTotal = isV2 && item.customIntProdTotal !== null && item.customIntProdTotal !== undefined && qty > 0;
  const hasExactLaborTotal = isV2 && item.customIntLaborTotal !== null && item.customIntLaborTotal !== undefined && qty > 0;

  const intProdUnit = hasExactProdTotal
    ? (mult > 0 ? Number((Number(item.customIntProdTotal) / mult).toFixed(3)) : 0)
    : ((isV2 && item.customIntProd !== null && item.customIntProd !== undefined)
        ? Math.max(0, Number(item.customIntProd) || 0)
        : baseIntProdUnit);

  const intLaborUnit = hasExactLaborTotal
    ? (mult > 0 ? Number((Number(item.customIntLaborTotal) / mult).toFixed(3)) : 0)
    : ((isV2 && item.customIntLabor !== null && item.customIntLabor !== undefined)
        ? Math.max(0, Number(item.customIntLabor) || 0)
        : baseIntLaborUnit);

  const listSubtotal = item.isOnline ? listPrice * qty * dur : listPrice * qty;
  const ownInternalSubtotal = hasExactProdTotal ? Math.round(Math.max(0, Number(item.customIntProdTotal) || 0)) : Math.round(intProdUnit * mult);
  const externalVendorSubtotal = hasExactLaborTotal ? Math.round(Math.max(0, Number(item.customIntLaborTotal) || 0)) : Math.round(intLaborUnit * mult);
  const intCostSubtotal = ownInternalSubtotal + externalVendorSubtotal;

  return {
    qty, dur, listPrice, listSubtotal,
    baseIntProdUnit, baseIntLaborUnit,
    hasExactProdTotal, hasExactLaborTotal,
    intProdUnit, intLaborUnit,
    ownInternalSubtotal, externalVendorSubtotal, intCostSubtotal,
  };
}

export function calculateTotals() {
  const state = ctx.state;
  const appConfig = ctx.appConfig;
  const itemResults = state.items.map(item => ({ item, ...getItemMetrics(item) }));
  const totalListPrice = itemResults.reduce((s, r) => s + r.listSubtotal, 0);
  const totalOwnInternalCost = itemResults.reduce((s, r) => s + r.ownInternalSubtotal, 0);
  const totalExternalVendorCost = itemResults.reduce((s, r) => s + r.externalVendorSubtotal, 0);
  const totalIntCost = totalOwnInternalCost + totalExternalVendorCost;

  // 統計本案總佔用車輛台數
  const totalVehicles = itemResults
    .filter(r => r.item.isVehicle || r.item.category === '車輛租賃')
    .reduce((s, r) => s + r.qty, 0);

  const taxRate = (Number(appConfig.rules.split.taxRate) || 5) / 100;
  const totalOwnInternalCostTaxed = Math.round(totalOwnInternalCost * (1 + taxRate));
  const totalExternalVendorCostTaxed = Math.round(totalExternalVendorCost * (1 + taxRate));
  const totalIntCostTaxed = Math.round(totalIntCost * (1 + taxRate));

  // 保證金（押金）獨立計算，不計入營收與毛利
  const depositPerBike = Math.max(0, Number(state.depositPerBike ?? appConfig.rules.split.defaultDepositPerBike ?? 2000) || 0);
  const totalDeposit = (state.depositCustomTotal !== null && state.depositCustomTotal !== undefined && state.depositCustomTotal !== '')
    ? Math.max(0, Math.round(Number(state.depositCustomTotal) || 0))
    : Math.round(totalVehicles * depositPerBike);

  let projectPrice = 0;
  let projectPriceTaxed = 0;

  if (state.stage === 'v2' && state.v2Strategy === 'absorb' && state.v1Snapshot) {
    projectPrice = Math.round(Number(state.v1Snapshot.projectPrice) || 0);
    projectPriceTaxed = Math.round(projectPrice * (1 + taxRate));
  } else if (state.pricingMode === 'manual') {
    if (state.manualPriceTaxed !== null && state.manualPriceTaxed !== undefined) {
      projectPriceTaxed = Math.round(Math.max(0, Number(state.manualPriceTaxed) || 0));
      projectPrice = Math.round(projectPriceTaxed / (1 + taxRate));
    } else {
      projectPrice = Math.round(Math.max(0, Number(state.manualPrice) || 0));
      projectPriceTaxed = Math.round(projectPrice * (1 + taxRate));
    }
  } else {
    const m = Math.min(0.99, Math.max(0, (Number(state.targetMargin) || 0) / 100));
    projectPrice = totalIntCost > 0 ? Math.round(totalIntCost / (1 - m)) : 0;
    projectPriceTaxed = Math.round(projectPrice * (1 + taxRate));
  }

  const discountRatio = totalListPrice > 0 ? (projectPrice / totalListPrice) : null;
  const discountOffPct = discountRatio !== null ? (1 - discountRatio) * 100 : 0;

  const wemoGp = projectPrice - totalIntCost;
  const wemoMargin = projectPrice > 0 ? (wemoGp / projectPrice) * 100 : 0;
  const netCashRetentionTaxed = projectPriceTaxed - totalExternalVendorCostTaxed;
  const grandTotalWithDeposit = projectPriceTaxed + totalDeposit;

  const ruleGroup = state.mode === 'long' ? appConfig.rules.long : appConfig.rules.short;
  const minDiscountRule = Number(ruleGroup.minDiscount) || 0;
  const minMarginRule = Number(ruleGroup.minMargin) || 0;
  const isLowDiscount = discountRatio !== null && projectPrice > 0 && (discountRatio * 10) < (minDiscountRule - 0.001);
  const isLowMargin = (projectPrice > 0 || totalIntCost > 0) && wemoMargin < (minMarginRule - 0.001);

  return {
    itemResults, totalVehicles, totalListPrice,
    totalOwnInternalCost, totalOwnInternalCostTaxed,
    totalExternalVendorCost, totalExternalVendorCostTaxed,
    totalIntCost, totalIntCostTaxed,
    totalDeposit, grandTotalWithDeposit, netCashRetentionTaxed,
    taxRate, projectPrice, projectPriceTaxed, discountRatio, discountOffPct,
    wemoGp, wemoMargin,
    minDiscountRule, minMarginRule, isLowDiscount, isLowMargin,
  };
}

export function syncVendorQuotesToItems() {
  const state = ctx.state;
  const quotes = Array.isArray(state.vendorQuotes) ? state.vendorQuotes : [];
  const grouped = new Map();

  quotes.forEach(q => {
    if (!q || !q.matchedItemId) return;
    // labor = 💸 委外廠商實支；prod = 🏢 WeMo 內部成本
    const cat = q.costCategory === 'prod' ? 'prod' : 'labor';
    const key = `${q.matchedItemId}__${cat}`;
    const prev = grouped.get(key) || { itemId: q.matchedItemId, category: cat, totalAmount: 0, calcQty: 0 };
    prev.totalAmount += Math.max(0, Number(q.totalAmount) || 0);
    prev.calcQty = Math.max(prev.calcQty, Math.max(1, Number(q.calcQty) || 1));
    grouped.set(key, prev);
  });

  grouped.forEach(g => {
    const item = state.items.find(i => i.id === g.itemId);
    if (!item) return;
    if (!item.qty || Number(item.qty) <= 0) item.qty = g.calcQty;
    const qty = Math.max(1, Number(item.qty) || 1);
    const dur = Math.max(1, Number(item.duration) || 1);
    const mult = item.isOnline ? (qty * dur) : qty;
    const avgUnit = Number((g.totalAmount / mult).toFixed(3));
    if (g.category === 'labor') {
      item.customIntLaborTotal = Math.round(g.totalAmount);
      item.customIntLabor = avgUnit;
    } else {
      item.customIntProdTotal = Math.round(g.totalAmount);
      item.customIntProd = avgUnit;
    }
  });
}

export function downloadCSV(filename, rows) {
  const bom = '\uFEFF';
  const csvContent = bom + rows.map(r => r.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportInternalCSV() {
  const state = ctx.state;
  const calc = calculateTotals();
  const rows = [
    ['專案名稱', state.projectName, '客戶', state.clientName, '模式', state.mode === 'long' ? '企業長租' : '活動短租', '階段', state.stage.toUpperCase(), '總佔車台數', calc.totalVehicles],
    [],
    ['類型', '品項名稱', '數量', '租期', '單位', '單位牌價', '牌價小計', '🏢 內部成本單價', '💸 委外實支單價', '成本小計(未稅)'],
  ];
  calc.itemResults.filter(r => r.qty > 0).forEach(r => {
    rows.push([
      r.item.category, r.item.name, r.qty, r.dur, r.item.unit,
      r.listPrice, r.listSubtotal, r.intProdUnit, r.intLaborUnit, r.intCostSubtotal
    ]);
  });
  rows.push([]);
  rows.push(['牌價總計 (未稅)', calc.totalListPrice]);
  rows.push(['租賃專案價 (未稅)', calc.projectPrice]);
  rows.push(['租賃專案價 (含稅)', calc.projectPriceTaxed]);
  rows.push(['🏢 WeMo 內部成本 (含稅)', calc.totalOwnInternalCostTaxed, '未稅', calc.totalOwnInternalCost]);
  rows.push(['💸 委外廠商實支 (含稅)', calc.totalExternalVendorCostTaxed, '未稅', calc.totalExternalVendorCost]);
  rows.push(['💵 實付扣除委外後現金留存 (含稅)', calc.netCashRetentionTaxed]);
  rows.push(['保證金 / 押金 (不計入營收毛利)', calc.totalDeposit]);
  rows.push(['WeMo 實際毛利 (未稅)', Math.round(calc.wemoGp)]);
  rows.push(['WeMo 毛利率 (%)', fmtDec(calc.wemoMargin, 1) + '%']);

  downloadCSV(`${state.projectName || 'WeMo租車報價'}_內部試算_${state.stage.toUpperCase()}.csv`, rows);
  showToast('已匯出企業租車內部試算 CSV', 'success');
}

export function exportExternalCSV() {
  const state = ctx.state;
  const calc = calculateTotals();
  const rows = [
    ['專案名稱', state.projectName, '承租企業', state.clientName, '租期', `${state.startDate} ~ ${state.endDate}`, '取還車地點', state.pickupLocation || ''],
    [],
    ['項次', '類別', '項目名稱', '數量', '租期', '單位', '牌價 (未稅)', '牌價小計 (未稅)'],
  ];
  calc.itemResults.filter(r => r.qty > 0).forEach((r, idx) => {
    rows.push([idx + 1, r.item.category, r.item.name, r.qty, r.dur, r.item.unit, r.listPrice, r.listSubtotal]);
  });
  rows.push([]);
  rows.push(['租賃牌價總計 (未稅)', calc.totalListPrice]);
  rows.push(['專案優惠價 (未稅)', calc.projectPrice]);
  rows.push([`營業稅 (${Math.round(calc.taxRate * 100)}%)`, calc.projectPriceTaxed - calc.projectPrice]);
  rows.push(['租金總計 (含稅)', calc.projectPriceTaxed]);
  rows.push(['保證金 / 押金 (還車無息退還)', calc.totalDeposit]);
  rows.push(['客戶應付總額 (租金含稅 ＋ 押金)', calc.grandTotalWithDeposit]);

  downloadCSV(`${state.projectName || 'WeMo租車報價'}_對外報價單_${state.stage.toUpperCase()}.csv`, rows);
  showToast('已匯出對外租車報價單 CSV', 'success');
}

export function copyVendorQuoteCommeetNote(quoteId) {
  const state = ctx.state;
  if (!Array.isArray(state.vendorQuotes)) return;
  const q = state.vendorQuotes.find(x => x.id === quoteId);
  if (!q) return;
  const item = state.items.find(i => i.id === q.matchedItemId);
  const effQty = Math.max(1, Number(item?.qty) || Number(q.calcQty) || 1);
  const unitQty = item?.unitQty || '式';
  const placementName = item?.name || q.itemName || '租車委外項目';
  const unitCost = Number((Number(q.totalAmount) / effQty).toFixed(3));
  const costPrefix = q.costCategory === 'prod' ? '內部費用' : '委外實支';
  const projTitle = (state.projectName || '企業租車專案').trim();
  const shortItem = (q.itemName || placementName).trim();

  const text = [
    `[廠商請款]${projTitle}(${shortItem})`,
    ``,
    `品名：${shortItem}`,
    `${costPrefix}單位成本：$${fmt(q.totalAmount)}/${effQty}${unitQty}${placementName} = $${fmtUnit(unitCost)}`,
    ``,
    `匯款金額：$${fmt(q.totalAmount)}`,
    `匯款廠商：${(q.vendorName || '（請填寫廠商名稱）').trim()}`,
  ].join('\n');

  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast('已複製 COMMEET [廠商請款] 事由文案！', 'success');
  } catch {
    showToast('複製失敗，請手動選取複製', 'warning');
  }
  ta.remove();
}
