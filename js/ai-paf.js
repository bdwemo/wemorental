// =============================================================================
// js/ai-paf.js — 階段 2 AI 委外報價單辨識 + 委刊單轉 PAF 與 Word (.doc) 匯出
// =============================================================================

import {
  LS_KEYS, ctx, lsGet, lsSet, lsRemove,
  fmt, fmtDec, fmtUnit, escapeHtml, showToast, markDirty, getTieredProdCost,
} from './state.js';
import { calculateTotals, syncVendorQuotesToItems } from './calc.js';
import { gasPost, registerProjectAttachment, showFileInViewer } from './cloud.js';

export function updateAiRouteBadge() {
  const targets = [
    document.getElementById('ai-quote-route-badge'),
    document.getElementById('paf-route-badge'),
  ].filter(Boolean);
  if (targets.length === 0) return;
  const localKey = (lsGet(LS_KEYS.geminiKey) || '').trim();
  let text = '⚡ 預覽 / 本機模式';
  let cls = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-slate-100 text-slate-600';
  if (localKey) {
    text = '🔑 使用本機個人 Key';
    cls = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-50 text-amber-800 border border-amber-200';
  } else if (ctx.isGasConnected && ctx.isGasAiEnabled) {
    text = '☁️ 團隊試算表後端就緒（免填 Key）';
    cls = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200';
  } else if (ctx.isGasConnected) {
    text = '⚠️ 後端尚未填入 API Key';
    cls = 'px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-50 text-amber-800 border border-amber-200';
  }
  targets.forEach(badge => { badge.textContent = text; badge.className = cls; });
}

export function saveOptionalGeminiKey(val) {
  const cleaned = String(val || '').trim();
  if (cleaned) {
    lsSet(LS_KEYS.geminiKey, cleaned);
    showToast('已在本機瀏覽器儲存個人備援 Gemini API Key', 'success');
  } else {
    lsRemove(LS_KEYS.geminiKey);
    showToast('已清除本機 Key，將改用團隊試算表後端', 'info');
  }
  updateAiRouteBadge();
}

export async function fetchGeminiWithBackoff(payload, maxRetries = 4) {
  const localKey = (lsGet(LS_KEYS.geminiKey) || '').trim();
  if (!localKey && ctx.isGasConnected && ctx.gasWebAppUrl && ctx.isGasAiEnabled) {
    const res = await gasPost('parseVendorQuote', { payload });
    if (res && res.data) return res.data;
    throw new Error('試算表後端未回傳 AI 辨識資料');
  }
  const apiKey = localKey || '';
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent?key=${apiKey}`;
  let delay = 1000;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (response.ok) return await response.json();
      if ((response.status === 429 || response.status >= 500) && attempt < maxRetries) {
        await new Promise(r => setTimeout(r, delay));
        delay *= 2;
        continue;
      }
      const errText = await response.text().catch(() => '');
      throw new Error(`API 請求失敗 (${response.status})${errText ? ': ' + errText.slice(0, 120) : ''}`);
    } catch (err) {
      if (attempt < maxRetries && (err.name === 'TypeError' || String(err).includes('Failed to fetch'))) {
        await new Promise(r => setTimeout(r, delay));
        delay *= 2;
        continue;
      }
      throw err;
    }
  }
}

// =============================================================================
// STAGE 2: AI VENDOR QUOTE SCANNER
// =============================================================================
export function openAiQuoteModal() {
  if (ctx.state.stage !== 'v2') { showToast('請先鎖定 V1 初估並進入階段 2，再使用委外報價單辨識功能。', 'warning'); return; }
  if (ctx.state.v2Finalized) { showToast('目前為最終鎖定狀態，請先點選「🔓 解除最終鎖定」再補傳新的報價單。', 'warning'); return; }
  const keyInput = document.getElementById('ai-optional-api-key');
  if (keyInput) keyInput.value = lsGet(LS_KEYS.geminiKey) || '';
  updateAiRouteBadge();
  const m = document.getElementById('modal-ai-quote-import');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}

export function closeAiQuoteModal() {
  const m = document.getElementById('modal-ai-quote-import');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

export function handleAiQuoteDrop(event) {
  event.preventDefault();
  document.getElementById('ai-quote-dropzone')?.classList.remove('border-indigo-500', 'bg-indigo-50/60');
  const file = event.dataTransfer?.files?.[0];
  if (file) loadAiQuoteFile(file);
}

export function handleAiQuoteInputChange(event) {
  const file = event.target?.files?.[0];
  if (file) loadAiQuoteFile(file);
  event.target.value = '';
}

export function loadAiQuoteFile(file) {
  const supportedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
  const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
  if (!supportedTypes.includes(mimeType) && !mimeType.startsWith('image/')) {
    showToast('不支援的檔案格式，請上傳圖片 (JPG/PNG/WEBP) 或 PDF 檔。', 'warning');
    return;
  }
  if (file.size > 15 * 1024 * 1024) { showToast('檔案大小超過 15MB，請壓縮後再試。', 'warning'); return; }
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = String(e.target.result || '');
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
    ctx.aiQuoteFileState = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name || '剪貼簿截圖.png',
      mimeType, base64, dataUrl, uploadedAt: new Date().toISOString(),
    };
    updateAiQuoteFilePreview();
    showToast(`已載入「${ctx.aiQuoteFileState.name}」（點檔名即可放大檢視）`, 'info');
  };
  reader.readAsDataURL(file);
}

export function clearAiQuoteFile() {
  ctx.aiQuoteFileState = null;
  updateAiQuoteFilePreview();
}

export function previewCurrentAiQuoteFile() {
  if (!ctx.aiQuoteFileState || !ctx.aiQuoteFileState.dataUrl) return;
  showFileInViewer({ ...ctx.aiQuoteFileState, category: '廠商報價' });
}

export function appendAiQuoteHint(snippet) {
  const ta = document.getElementById('ai-quote-text-input');
  if (!ta) return;
  const cur = ta.value.trim();
  ta.value = cur ? `${cur}\n${snippet}` : snippet;
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

export function clearAiQuoteText() {
  const ta = document.getElementById('ai-quote-text-input');
  if (ta) { ta.value = ''; ta.focus(); }
}

function updateAiQuoteFilePreview() {
  const emptyEl = document.getElementById('ai-quote-file-empty');
  const prevEl = document.getElementById('ai-quote-file-preview');
  const imgEl = document.getElementById('ai-quote-img-thumb');
  const pdfEl = document.getElementById('ai-quote-pdf-badge');
  const nameEl = document.getElementById('ai-quote-file-name');
  if (!emptyEl || !prevEl) return;

  if (!ctx.aiQuoteFileState) {
    emptyEl.classList.remove('hidden');
    prevEl.classList.add('hidden');
    if (imgEl) { imgEl.src = ''; imgEl.classList.add('hidden'); }
    if (pdfEl) pdfEl.classList.add('hidden');
    return;
  }
  emptyEl.classList.add('hidden');
  prevEl.classList.remove('hidden');
  if (nameEl) nameEl.textContent = ctx.aiQuoteFileState.name;
  if (ctx.aiQuoteFileState.mimeType === 'application/pdf') {
    if (imgEl) imgEl.classList.add('hidden');
    if (pdfEl) pdfEl.classList.remove('hidden');
  } else {
    if (pdfEl) pdfEl.classList.add('hidden');
    if (imgEl) { imgEl.src = ctx.aiQuoteFileState.dataUrl; imgEl.classList.remove('hidden'); }
  }
}

export async function runAiQuoteExtraction() {
  const textInput = (document.getElementById('ai-quote-text-input')?.value || '').trim();
  if (!ctx.aiQuoteFileState && !textInput) {
    showToast('請先上傳報價單圖片／PDF，或貼上廠商報價文字。', 'warning');
    return;
  }
  const btn = document.getElementById('btn-run-ai-quote');
  const loadingEl = document.getElementById('ai-quote-loading');
  const resultSec = document.getElementById('ai-quote-results-section');
  if (btn) { btn.disabled = true; btn.textContent = '辨識中...'; }
  if (loadingEl) loadingEl.classList.remove('hidden');
  if (resultSec) resultSec.classList.add('hidden');

  try {
    const catalogSummary = ctx.state.items.map(it => ({
      id: it.id, name: it.name, category: it.category, currentQty: Number(it.qty) || 0, unitQty: it.unitQty || '式',
    }));
    const systemPrompt = [
      '你是 WeMo Scooter 企業租車專案的專業採購與成本分析助理。',
      '請從委外廠商報價單或發票（圖片、PDF 或文字）中，擷取每一筆報價項目的「廠商名稱 (vendorName)」、「品名 (vendorItemName)」、「該項總報價金額 (totalAmount)」、「報價單上標示數量 (detectedQty)」與「使用者於補述中指定的換算數量 (userSpecifiedQty)」，並對應到平台版位清單 id。',
      '1. 若單據僅寫總包金額或「1式」，請將總金額完整填入 totalAmount 並將 isLumpSumOne 設為 true。',
      '2. 若有含稅總價與未稅價，優先將含稅總價填入 totalAmount。',
      '3. costCategory 判斷為 "labor"（施作/安裝/派樣/拆貼）或 "prod"（印刷/輸出/材料製作）。',
      '4. matchedItemId 優先挑選 currentQty > 0 的項目。',
      '5. 使用者文字補述為最高優先權。',
    ].join('\n');

    const supplementBlock = ctx.aiQuoteFileState && textInput
      ? `\n【使用者針對附檔報價單的文字補述（最高優先權）】：\n${textInput}`
      : (textInput ? `\n廠商報價／發票文字內容：\n${textInput}` : '\n請解析附檔中的委外廠商報價單或發票。');

    const parts = [{ text: `目前專案的平台版位清單：\n${JSON.stringify(catalogSummary)}${supplementBlock}` }];
    if (ctx.aiQuoteFileState?.base64) {
      parts.push({ inlineData: { mimeType: ctx.aiQuoteFileState.mimeType, data: ctx.aiQuoteFileState.base64 } });
    }

    const payload = {
      contents: [{ role: 'user', parts }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            vendorName: { type: 'STRING' },
            isTaxIncluded: { type: 'BOOLEAN' },
            notes: { type: 'STRING' },
            matches: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  matchedItemId: { type: 'STRING' },
                  vendorItemName: { type: 'STRING' },
                  costCategory: { type: 'STRING' },
                  totalAmount: { type: 'NUMBER' },
                  unitPrice: { type: 'NUMBER' },
                  detectedQty: { type: 'NUMBER' },
                  userSpecifiedQty: { type: 'NUMBER' },
                  isLumpSumOne: { type: 'BOOLEAN' },
                  reason: { type: 'STRING' },
                },
                required: ['vendorItemName', 'costCategory', 'totalAmount'],
              },
            },
          },
          required: ['matches'],
        },
      },
    };

    const result = await fetchGeminiWithBackoff(payload);
    const rawJson = result?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) throw new Error('AI 未回傳可解析的辨識結果');
    const parsed = JSON.parse(rawJson);

    const validIds = new Set(ctx.state.items.map(i => i.id));
    const rawMatches = Array.isArray(parsed.matches) ? parsed.matches : [];
    const defaultVendor = String(parsed.vendorName || '').trim();
    const defaultNote = (ctx.aiQuoteFileState && textInput) ? textInput.replace(/\s+/g, ' ').slice(0, 120) : '';

    ctx.aiQuoteDraftMatches = rawMatches.map(m => {
      const fallbackActiveId = ctx.state.items.find(i => Number(i.qty) > 0)?.id || '';
      const itemId = validIds.has(m.matchedItemId) ? m.matchedItemId : fallbackActiveId;
      const matchedItem = ctx.state.items.find(i => i.id === itemId);
      const userQty = Math.max(0, Number(m.userSpecifiedQty) || 0);
      const detQty = Math.max(0, Number(m.detectedQty) || 0);
      const v1Qty = matchedItem ? Math.max(0, Number(matchedItem.qty) || 0) : 0;
      const isLumpSum = Boolean(m.isLumpSumOne) || detQty <= 1;
      const rawTotal = Math.max(0, Number(m.totalAmount) || 0) || (Math.max(0, Number(m.unitPrice) || 0) * Math.max(1, detQty));

      let resolvedQty = 1, needsManualQty = false;
      if (userQty > 0) resolvedQty = userQty;
      else if (v1Qty > 0) resolvedQty = v1Qty;
      else if (!isLumpSum && detQty > 1) resolvedQty = detQty;
      else { resolvedQty = detQty > 0 ? detQty : 1; needsManualQty = (v1Qty === 0 && resolvedQty <= 1); }

      return {
        selected: Boolean(itemId) || rawMatches.length === 1,
        vendorName: defaultVendor,
        matchedItemId: itemId,
        vendorItemName: String(m.vendorItemName || '委外施作／製作項目'),
        costCategory: m.costCategory === 'labor' ? 'labor' : 'prod',
        totalAmount: Math.round(rawTotal),
        calcQty: resolvedQty,
        needsManualQty,
        reason: String(m.reason || ''),
        userNote: defaultNote,
      };
    });

    const taxCheckbox = document.getElementById('ai-quote-convert-tax');
    if (taxCheckbox) taxCheckbox.checked = false;
    const vendorBadge = document.getElementById('ai-quote-vendor-badge');
    if (vendorBadge) {
      if (defaultVendor) { vendorBadge.textContent = `偵測廠商：${defaultVendor}`; vendorBadge.classList.remove('hidden'); }
      else vendorBadge.classList.add('hidden');
    }
    const notesEl = document.getElementById('ai-quote-ai-notes');
    if (notesEl) notesEl.textContent = parsed.notes ? `AI 判讀備註：${parsed.notes}` : '系統已自動將「廠商總報價 ÷ 本案版位數量」換算為單位成本，核對無誤即可加入本批報價清單。';

    renderAiQuoteResults();
    if (resultSec) resultSec.classList.remove('hidden');
    showToast(`辨識完成！共擷取 ${ctx.aiQuoteDraftMatches.length} 筆報價項目`, 'success');
  } catch (err) {
    console.warn('AI quote extraction error:', err);
    showToast('AI 辨識失敗：請確認網路連線（若尚未在試算表後端設定 Key，請展開進階設定填入）。', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<span>✨ 開始 AI 辨識本批報價單</span>'; }
    if (loadingEl) loadingEl.classList.add('hidden');
  }
}

export function toggleAiTaxConversion() { renderAiQuoteResults(); }

export function updateAiMatchField(idx, field, val) {
  const row = ctx.aiQuoteDraftMatches[idx];
  if (!row) return;
  if (field === 'selected') row.selected = Boolean(val);
  else if (field === 'matchedItemId') {
    row.matchedItemId = val;
    if (val) {
      row.selected = true;
      const matchedItem = ctx.state.items.find(i => i.id === val);
      if (matchedItem && Number(matchedItem.qty) > 0) { row.calcQty = Number(matchedItem.qty); row.needsManualQty = false; }
      else if (row.calcQty <= 1) row.needsManualQty = true;
    }
  } else if (field === 'costCategory' || field === 'vendorName' || field === 'vendorItemName' || field === 'userNote') {
    row[field] = val;
  } else if (field === 'totalAmount') {
    row.totalAmount = Math.max(0, Math.round(Number(val) || 0));
  } else if (field === 'calcQty') {
    row.calcQty = Math.max(1, Number(val) || 1);
    if (row.calcQty > 1) row.needsManualQty = false;
  }
  renderAiQuoteResults();
}

export function liveUpdateAiMatchNumber(idx, field, val) {
  const row = ctx.aiQuoteDraftMatches[idx];
  if (!row) return;
  if (field === 'totalAmount') row.totalAmount = Math.max(0, Math.round(Number(val) || 0));
  else if (field === 'calcQty') { row.calcQty = Math.max(1, Number(val) || 1); if (row.calcQty > 1) row.needsManualQty = false; }

  const convertTax = Boolean(document.getElementById('ai-quote-convert-tax')?.checked);
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  const appliedTotal = convertTax ? Math.round(row.totalAmount / (1 + taxRate)) : row.totalAmount;
  const qty = Math.max(1, Number(row.calcQty) || 1);
  const unitCost = Number((appliedTotal / qty).toFixed(3));
  const matchedItem = ctx.state.items.find(i => i.id === row.matchedItemId);
  const unitQtyLabel = matchedItem?.unitQty || '單位';

  const cell = document.getElementById(`ai-unit-cost-cell-${idx}`);
  if (cell) {
    cell.innerHTML = `<div class="font-bold text-emerald-700">$${fmtUnit(unitCost)} / ${escapeHtml(unitQtyLabel)}</div><div class="text-[10px] text-slate-400">$${fmt(appliedTotal)} ÷ ${fmt(qty)}</div>`;
  }
  if (row.calcQty > 1) document.getElementById(`ai-qty-warn-${idx}`)?.classList.add('hidden');
}

export function renderAiQuoteResults() {
  const tbody = document.getElementById('ai-quote-results-tbody');
  const applyBtn = document.getElementById('btn-apply-ai-quote');
  const convertTax = Boolean(document.getElementById('ai-quote-convert-tax')?.checked);
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  if (!tbody) return;

  if (ctx.aiQuoteDraftMatches.length === 0) {
    tbody.innerHTML = `<tr><td colspan="8" class="py-8 text-center text-slate-400">未偵測到明確的報價金額，請確認檔案清晰度或補充文字後重試。</td></tr>`;
    if (applyBtn) applyBtn.disabled = true;
    return;
  }

  const sortedCatalog = [...ctx.state.items].sort((a, b) => (Number(b.qty) > 0 ? 1 : 0) - (Number(a.qty) > 0 ? 1 : 0));
  tbody.innerHTML = ctx.aiQuoteDraftMatches.map((m, idx) => {
    const appliedTotal = convertTax ? Math.round(m.totalAmount / (1 + taxRate)) : m.totalAmount;
    const qty = Math.max(1, Number(m.calcQty) || 1);
    const unitCost = Number((appliedTotal / qty).toFixed(3));
    const matchedItem = ctx.state.items.find(i => i.id === m.matchedItemId);
    const unitQtyLabel = matchedItem?.unitQty || '單位';
    const canApply = m.selected && Boolean(m.matchedItemId);
    const showQtyWarn = Boolean(m.needsManualQty);

    return `
      <tr class="${canApply ? 'bg-indigo-50/25' : 'opacity-60'}">
        <td class="py-2.5 px-2 text-center"><input type="checkbox" ${m.selected ? 'checked' : ''} class="w-4 h-4 accent-indigo-600 cursor-pointer" onchange="updateAiMatchField(${idx}, 'selected', this.checked)" /></td>
        <td class="py-2 px-2"><input type="text" value="${escapeHtml(m.vendorName || '')}" placeholder="廠商名稱" class="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none focus:ring-2 focus:ring-indigo-500" onchange="updateAiMatchField(${idx}, 'vendorName', this.value)" /></td>
        <td class="py-2 px-2">
          <input type="text" value="${escapeHtml(m.vendorItemName)}" class="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900 outline-none focus:ring-2 focus:ring-indigo-500" onchange="updateAiMatchField(${idx}, 'vendorItemName', this.value)" />
          <input type="text" value="${escapeHtml(m.userNote || '')}" placeholder="選填備註（將保留於報價清單）" class="mt-1 w-full px-2 py-1 rounded border border-slate-200 bg-slate-50 focus:bg-white text-[11px] text-slate-600 outline-none" onchange="updateAiMatchField(${idx}, 'userNote', this.value)" />
          ${m.reason ? `<div class="text-[10px] text-slate-400 mt-0.5">${escapeHtml(m.reason)}</div>` : ''}
        </td>
        <td class="py-2 px-2">
          <select class="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none focus:ring-2 focus:ring-indigo-500" onchange="updateAiMatchField(${idx}, 'matchedItemId', this.value)">
            <option value="">-- 請選擇對應版位 --</option>
            ${sortedCatalog.map(it => `<option value="${it.id}" ${m.matchedItemId === it.id ? 'selected' : ''}>${escapeHtml(it.name)}${Number(it.qty) > 0 ? ` (本案 ${fmt(it.qty)}${it.unitQty || ''})` : ' (階段1未填數量)'}</option>`).join('')}
          </select>
        </td>
        <td class="py-2 px-2">
          <select class="w-full px-2 py-1.5 rounded-lg border border-slate-300 bg-white outline-none focus:ring-2 focus:ring-indigo-500" onchange="updateAiMatchField(${idx}, 'costCategory', this.value)">
            <option value="labor" ${m.costCategory === 'labor' ? 'selected' : ''}>💸 委外廠商實支</option>
            <option value="prod" ${m.costCategory === 'prod' ? 'selected' : ''}>🏢 WeMo 內部成本</option>
          </select>
        </td>
        <td class="py-2 px-2 text-right"><input type="number" min="0" step="1" value="${m.totalAmount}" class="w-full px-2 py-1.5 rounded-lg border border-indigo-300 bg-white text-right font-bold text-indigo-900 outline-none" oninput="liveUpdateAiMatchNumber(${idx}, 'totalAmount', this.value)" onchange="updateAiMatchField(${idx}, 'totalAmount', this.value)" /></td>
        <td class="py-2 px-2 text-right">
          <input type="number" min="1" step="1" value="${qty}" class="w-full px-2 py-1.5 rounded-lg border ${showQtyWarn ? 'border-amber-400 bg-amber-50 font-bold text-amber-900 ring-2 ring-amber-200' : 'border-slate-300 bg-white'} text-right outline-none" oninput="liveUpdateAiMatchNumber(${idx}, 'calcQty', this.value)" onchange="updateAiMatchField(${idx}, 'calcQty', this.value)" />
          <div id="ai-qty-warn-${idx}" class="${showQtyWarn ? '' : 'hidden'} text-[10px] text-amber-700 font-semibold mt-1 text-left leading-tight">⚠️ 請輸入實際總數</div>
        </td>
        <td id="ai-unit-cost-cell-${idx}" class="py-2.5 px-2.5 text-right whitespace-nowrap">
          <div class="font-bold text-emerald-700">$${fmtUnit(unitCost)} / ${escapeHtml(unitQtyLabel)}</div>
          <div class="text-[10px] text-slate-400">$${fmt(appliedTotal)} ÷ ${fmt(qty)}</div>
        </td>
      </tr>
    `;
  }).join('');

  const activeCount = ctx.aiQuoteDraftMatches.filter(m => m.selected && m.matchedItemId).length;
  if (applyBtn) {
    applyBtn.disabled = activeCount === 0;
    applyBtn.textContent = activeCount > 0 ? `➕ 加入本批 ${activeCount} 筆報價單（自動累加）` : '➕ 加入本批報價單至階段 2';
  }
}

export function applyAiQuoteResults() {
  if (ctx.state.v2Finalized) { showToast('最終版本已鎖定，請先解除鎖定再加入報價單。', 'warning'); return; }
  const convertTax = Boolean(document.getElementById('ai-quote-convert-tax')?.checked);
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  const selectedRows = ctx.aiQuoteDraftMatches.filter(m => m.selected && m.matchedItemId);
  if (selectedRows.length === 0) { showToast('請至少勾選一筆已對應版位的項目', 'warning'); return; }

  if (!Array.isArray(ctx.state.vendorQuotes)) ctx.state.vendorQuotes = [];
  const srcName = ctx.aiQuoteFileState?.name || 'AI 文字辨識';
  const srcFileId = ctx.aiQuoteFileState ? registerProjectAttachment(ctx.aiQuoteFileState, '廠商報價') : null;

  selectedRows.forEach(m => {
    const finalTotal = convertTax ? Math.round(m.totalAmount / (1 + taxRate)) : Math.round(m.totalAmount);
    const targetItem = ctx.state.items.find(i => i.id === m.matchedItemId);
    if (targetItem && (!targetItem.qty || Number(targetItem.qty) <= 0) && m.calcQty > 0) targetItem.qty = m.calcQty;
    ctx.state.vendorQuotes.push({
      id: `vq_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      vendorName: (m.vendorName || '').trim() || '委外廠商',
      itemName: (m.vendorItemName || '').trim() || '施作／製作項目',
      matchedItemId: m.matchedItemId,
      costCategory: m.costCategory === 'labor' ? 'labor' : 'prod',
      totalAmount: finalTotal,
      calcQty: Math.max(1, Number(m.calcQty) || 1),
      note: (m.userNote || '').trim(),
      sourceName: srcName,
      sourceFileId: srcFileId,
      createdAt: new Date().toISOString(),
    });
  });

  syncVendorQuotesToItems();
  clearAiQuoteFile();
  const textEl = document.getElementById('ai-quote-text-input');
  if (textEl) textEl.value = '';
  ctx.aiQuoteDraftMatches = [];
  document.getElementById('ai-quote-results-section')?.classList.add('hidden');
  markDirty();
  closeAiQuoteModal();
  ctx.renderAll();
  showToast(`已加入 ${selectedRows.length} 筆廠商報價（目前累計 ${ctx.state.vendorQuotes.length} 筆）！`, 'success');
}

// =============================================================================
// INSERTION ORDER TO PAF GENERATOR & WORD (.DOC) EXPORT
// =============================================================================
function ensureProjectPrefix(name, isAgency) {
  let cleaned = String(name || '').trim().replace(/^(租車_|LINE\s*GO代銷_)/i, '').trim() || '未命名專案';
  return isAgency ? `LINE GO代銷_${cleaned}` : `租車_${cleaned}`;
}

function getCurrentPafVersion() {
  const now = new Date();
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')} V1`;
}

function updatePafModeButtons() {
  const btnD = document.getElementById('btn-paf-mode-direct');
  const btnA = document.getElementById('btn-paf-mode-agency');
  if (!btnD || !btnA) return;
  if (ctx.currentPafMode === 'agency') {
    btnD.className = 'px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition';
    btnA.className = 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 text-white transition';
  } else {
    btnD.className = 'px-3 py-1.5 text-xs font-semibold rounded-lg bg-violet-600 text-white transition';
    btnA.className = 'px-3 py-1.5 text-xs font-semibold rounded-lg text-slate-600 hover:text-slate-900 transition';
  }
}

export function setPafMode(mode) {
  ctx.currentPafMode = mode === 'agency' ? 'agency' : 'direct';
  updatePafModeButtons();
  if (ctx.pafData) {
    ctx.pafData.pafMode = ctx.currentPafMode;
    ctx.pafData.projectName = ensureProjectPrefix(ctx.pafData.projectName, ctx.currentPafMode === 'agency');
    renderPafEditor();
  }
}

export function openPafModal() {
  const keyInput = document.getElementById('paf-optional-api-key');
  if (keyInput) keyInput.value = lsGet(LS_KEYS.geminiKey) || '';
  if (!ctx.pafData) ctx.currentPafMode = ctx.state.mode === 'agency' ? 'agency' : 'direct';
  updatePafModeButtons();
  updateAiRouteBadge();
  const m = document.getElementById('modal-paf-generator');
  if (m) { m.classList.remove('hidden'); m.classList.add('flex'); }
}

export function closePafModal() {
  const m = document.getElementById('modal-paf-generator');
  if (m) { m.classList.add('hidden'); m.classList.remove('flex'); }
}

export function handlePafDrop(event) {
  event.preventDefault();
  document.getElementById('paf-dropzone')?.classList.remove('border-violet-500', 'bg-violet-50/60');
  const file = event.dataTransfer?.files?.[0];
  if (file) loadPafFile(file);
}

export function handlePafInputChange(event) {
  const file = event.target?.files?.[0];
  if (file) loadPafFile(file);
  event.target.value = '';
}

export function loadPafFile(file) {
  const supportedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'];
  const mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
  if (!supportedTypes.includes(mimeType) && !mimeType.startsWith('image/')) { showToast('不支援的檔案格式，請上傳圖片或 PDF 檔。', 'warning'); return; }
  if (file.size > 15 * 1024 * 1024) { showToast('檔案大小超過 15MB，請壓縮後再試。', 'warning'); return; }
  const reader = new FileReader();
  reader.onload = (e) => {
    const dataUrl = String(e.target.result || '');
    const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
    ctx.pafFileState = {
      id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: file.name || '委刊單截圖.png',
      mimeType, base64, dataUrl, uploadedAt: new Date().toISOString(),
    };
    updatePafFilePreview();
    showToast(`已載入委刊單「${ctx.pafFileState.name}」`, 'info');
  };
  reader.readAsDataURL(file);
}

export function clearPafFile() {
  ctx.pafFileState = null;
  updatePafFilePreview();
}

export function previewCurrentPafFile() {
  if (!ctx.pafFileState || !ctx.pafFileState.dataUrl) return;
  showFileInViewer({ ...ctx.pafFileState, category: '委刊單' });
}

function updatePafFilePreview() {
  const emptyEl = document.getElementById('paf-file-empty');
  const prevEl = document.getElementById('paf-file-preview');
  const imgEl = document.getElementById('paf-img-thumb');
  const pdfEl = document.getElementById('paf-pdf-badge');
  const nameEl = document.getElementById('paf-file-name');
  if (!emptyEl || !prevEl) return;
  if (!ctx.pafFileState) {
    emptyEl.classList.remove('hidden'); prevEl.classList.add('hidden');
    if (imgEl) { imgEl.src = ''; imgEl.classList.add('hidden'); }
    if (pdfEl) pdfEl.classList.add('hidden');
    return;
  }
  emptyEl.classList.add('hidden'); prevEl.classList.remove('hidden');
  if (nameEl) nameEl.textContent = ctx.pafFileState.name;
  if (ctx.pafFileState.mimeType === 'application/pdf') {
    if (imgEl) imgEl.classList.add('hidden');
    if (pdfEl) pdfEl.classList.remove('hidden');
  } else {
    if (pdfEl) pdfEl.classList.add('hidden');
    if (imgEl) { imgEl.src = ctx.pafFileState.dataUrl; imgEl.classList.remove('hidden'); }
  }
}

function findCatalogItem(itemName, matchedCatalogId) {
  const catalog = ctx.appConfig.catalog || [];
  let cat = matchedCatalogId ? catalog.find(c => c.id === matchedCatalogId) : null;
  if (!cat && itemName) {
    const norm = String(itemName).toLowerCase().replace(/[\s()（）]/g, '');
    cat = catalog.find(c => {
      const cNorm = String(c.name || '').toLowerCase().replace(/[\s()（）]/g, '');
      return norm.includes(cNorm) || cNorm.includes(norm);
    });
    if (!cat) {
      if (norm.includes('前斜板') || norm.includes('車貼') || norm.includes('車身')) cat = catalog.find(c => c.id === 'front_body');
      else if (norm.includes('擋泥板')) cat = catalog.find(c => c.id === 'mudguard');
      else if (norm.includes('安全帽')) cat = catalog.find(c => c.id === 'helmet');
      else if (norm.includes('廣播')) cat = catalog.find(c => c.id === 'broadcast');
      else if (norm.includes('tag') || norm.includes('吊牌')) cat = catalog.find(c => c.id === 'wemo_tag');
      else if (norm.includes('派樣')) cat = catalog.find(c => c.id === 'sampling');
      else if (norm.includes('導購')) cat = catalog.find(c => c.id === 'post_ride');
      else if (norm.includes('pin')) cat = catalog.find(c => c.id === 'map_pin');
      else if (norm.includes('橫幅') || norm.includes('banner')) cat = catalog.find(c => c.id === 'hp_banner');
      else if (norm.includes('icon')) cat = catalog.find(c => c.id === 'hp_icon');
      else if (norm.includes('蓋板') || norm.includes('popup')) cat = catalog.find(c => c.id === 'hp_popup');
      else if (norm.includes('貼文')) cat = catalog.find(c => c.id === 'social_post');
      else if (norm.includes('騎乘券')) cat = catalog.find(c => c.id === 'ride_coupon');
    }
  }
  return cat || null;
}

function findCatalogInternalUnitCost(itemName, qty, matchedCatalogId) {
  const cat = findCatalogItem(itemName, matchedCatalogId);
  if (!cat) return 0;
  const prod = cat.costType === 'tiered' ? getTieredProdCost(cat, qty) : (Number(cat.intProd) || 0);
  return prod + (Number(cat.intLabor) || 0);
}

function parseDurationForItem(durationText, catalogItem) {
  const text = String(durationText || '').trim();
  const match = text.match(/(\d+(?:\.\d+)?)/);
  const num = match ? Number(match[1]) : 1;
  if (!isFinite(num) || num <= 0) return 1;
  if (catalogItem && catalogItem.unitTime === '7天' && text.includes('天')) return Math.max(1, Math.round(num / 7));
  return Math.max(1, Math.round(num));
}

export function generatePafFromWorkspace() {
  const state = ctx.state;
  const calc = calculateTotals();
  const activeItems = calc.itemResults.filter(r => r.qty > 0);
  if (activeItems.length === 0) { showToast('主報價表尚未輸入任何版位數量，請先填入數量再生成 PAF。', 'warning'); return; }

  const isAgencyFormat = ctx.currentPafMode === 'agency' || state.mode === 'agency';
  if (isAgencyFormat && ctx.currentPafMode !== 'agency') { ctx.currentPafMode = 'agency'; updatePafModeButtons(); }

  const startSlash = (state.startDate || '').replace(/-/g, '/');
  const endSlash = (state.endDate || '').replace(/-/g, '/');
  const scheduleSlash = (startSlash && endSlash) ? `${startSlash}-${endSlash}` : '';
  const scheduleIso = (state.startDate && state.endDate) ? `${state.startDate} to ${state.endDate}` : '【請確認時程起訖】';

  const formatDurText = (r) => {
    const ut = r.item.unitTime || '個月';
    if (ut === '月') return `${r.dur}個月`;
    if (ut === '7天') return `${r.dur}週`;
    return `${r.dur}${ut}`;
  };

  ctx.pafData = {
    pafMode: isAgencyFormat ? 'agency' : 'direct',
    version: getCurrentPafVersion(),
    department: '商務開發 (BD)',
    handler: '（請填寫承辦人）',
    projectName: ensureProjectPrefix(state.projectName, isAgencyFormat),
    partner: (state.clientName || '').trim() || '（請填寫合作對象）',
    schedule: scheduleIso,
    projectPriceTaxed: calc.projectPriceTaxed,
    revUntaxed: calc.projectPrice,
    commRate: Number(state.agencyParams.commRate) || 20,
    cashRate: Number(state.agencyParams.cashRate) || 2,
    lgShareRate: Number(state.agencyParams.lgShareRate) || 50,
    items: activeItems.map(r => {
      const durText = formatDurText(r);
      return {
        name: `${r.item.name}${r.item.isBonus ? '(贈)' : ''}`,
        category: r.item.category || '車體',
        qty: r.qty, durationText: durText, unit: r.item.unitQty || '式',
        unitListPrice: r.listPrice, extUnitCost: 0,
        internalUnitCost: r.qty > 0 ? Number((r.intCostSubtotal / r.qty).toFixed(3)) : (r.intProdUnit + r.intLaborUnit),
        matchedCatalogId: r.item.id,
        milestoneDate: scheduleSlash ? (isAgencyFormat ? scheduleSlash : `${scheduleSlash.replace('-', '~')}（${durText}）`) : '【請確認實際執行日期】',
      };
    }),
  };

  renderPafEditor();
  document.getElementById('paf-editor-section')?.classList.remove('hidden');
  showToast(`已依主報價表生成「${isAgencyFormat ? 'LINE GO 代銷版' : '一般直客版'}」PAF！`, 'success');
}

export async function runPafExtraction() {
  const textInput = (document.getElementById('paf-text-input')?.value || '').trim();
  if (!ctx.pafFileState && !textInput) { showToast('請先上傳委刊單圖片／PDF，或貼上委刊單文字。', 'warning'); return; }

  const btn = document.getElementById('btn-run-paf-extract');
  const loadingEl = document.getElementById('paf-loading');
  const editorSec = document.getElementById('paf-editor-section');
  if (btn) { btn.disabled = true; btn.textContent = 'AI 辨識中...'; }
  if (loadingEl) loadingEl.classList.remove('hidden');
  if (editorSec) editorSec.classList.add('hidden');

  try {
    const catalogRef = (ctx.appConfig.catalog || []).map(c => ({ id: c.id, name: c.name }));
    const isAgencyExtract = ctx.currentPafMode === 'agency';
    const systemPrompt = [
      '你是 WeMo Scooter 商務開發(BD)部門助理，請解析「行銷服務委刊單」（圖片、PDF 或文字）並輸出 JSON。',
      '擷取 projectName、handler、partner、schedule (YYYY-MM-DD to YYYY-MM-DD)、scheduleSlash (YYYY/MM/DD~YYYY/MM/DD)、items (name, qty, durationText, unit, unitListPrice, listSubtotal, matchedCatalogId, milestoneDate)、totalListPrice、projectPriceUntaxed、projectPriceTaxed。',
    ].join('\n');

    const parts = [{ text: `平台標準版位清單：\n${JSON.stringify(catalogRef)}\n${textInput ? '委刊單文字內容：\n' + textInput : '請解析附檔中的委刊單內容。'}` }];
    if (ctx.pafFileState?.base64) parts.push({ inlineData: { mimeType: ctx.pafFileState.mimeType, data: ctx.pafFileState.base64 } });

    const payload = {
      contents: [{ role: 'user', parts }],
      systemInstruction: { parts: [{ text: systemPrompt }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            projectName: { type: 'STRING' }, handler: { type: 'STRING' }, partner: { type: 'STRING' },
            schedule: { type: 'STRING' }, scheduleSlash: { type: 'STRING' },
            totalListPrice: { type: 'NUMBER' }, projectPriceUntaxed: { type: 'NUMBER' }, projectPriceTaxed: { type: 'NUMBER' },
            items: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  name: { type: 'STRING' }, qty: { type: 'NUMBER' }, durationText: { type: 'STRING' },
                  unit: { type: 'STRING' }, unitListPrice: { type: 'NUMBER' }, listSubtotal: { type: 'NUMBER' },
                  matchedCatalogId: { type: 'STRING' }, milestoneDate: { type: 'STRING' },
                },
                required: ['name', 'qty', 'unitListPrice'],
              },
            },
          },
          required: ['projectName', 'items'],
        },
      },
    };

    const result = await fetchGeminiWithBackoff(payload);
    const rawJson = result?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawJson) throw new Error('AI 未回傳可解析的委刊單資料');
    const parsed = JSON.parse(rawJson);

    const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
    const items = (Array.isArray(parsed.items) ? parsed.items : []).map(it => {
      const qty = Math.max(0, Number(it.qty) || 0);
      const matchedCat = findCatalogItem(it.name, it.matchedCatalogId);
      const durText = String(it.durationText || '1個月').trim();
      return {
        name: String(it.name || '未命名項目').trim(),
        category: matchedCat ? (matchedCat.category || '車體') : '車體',
        qty, durationText: durText, unit: String(it.unit || '式').trim(),
        unitListPrice: Math.max(0, Number(it.unitListPrice) || 0),
        extUnitCost: matchedCat ? (Number(matchedCat.extProd) || 0) : 0,
        internalUnitCost: findCatalogInternalUnitCost(it.name, qty, matchedCat ? matchedCat.id : it.matchedCatalogId),
        matchedCatalogId: matchedCat ? matchedCat.id : '',
        milestoneDate: String(it.milestoneDate || '').trim() || (parsed.scheduleSlash ? `${parsed.scheduleSlash}（${durText}）` : '【請確認實際執行日期】'),
      };
    });

    const parsedTaxed = Math.max(0, Number(parsed.projectPriceTaxed) || 0);
    const parsedUntaxed = Math.max(0, Number(parsed.projectPriceUntaxed) || 0) || Math.round(parsedTaxed / (1 + taxRate));

    ctx.pafData = {
      pafMode: isAgencyExtract ? 'agency' : 'direct',
      version: getCurrentPafVersion(),
      department: '商務開發 (BD)',
      handler: String(parsed.handler || '').trim() || '（請填寫承辦人）',
      projectName: ensureProjectPrefix(parsed.projectName, isAgencyExtract),
      partner: String(parsed.partner || '').trim() || '（請填寫合作對象）',
      schedule: String(parsed.schedule || '').trim() || '【請確認時程起訖】',
      projectPriceTaxed: parsedTaxed || Math.round(parsedUntaxed * (1 + taxRate)),
      revUntaxed: parsedUntaxed,
      commRate: Number(({ commRate: 0, cashRate: 0, lgShareRate: 0 }).commRate) || 20,
      cashRate: Number(({ commRate: 0, cashRate: 0, lgShareRate: 0 }).cashRate) || 2,
      lgShareRate: Number(({ commRate: 0, cashRate: 0, lgShareRate: 0 }).lgShareRate) || 50,
      items,
    };

    renderPafEditor();
    if (editorSec) editorSec.classList.remove('hidden');
    if (ctx.pafFileState?.dataUrl) { registerProjectAttachment(ctx.pafFileState, '委刊單'); markDirty(); }

    if (document.getElementById('paf-auto-sync-main')?.checked) {
      const filled = applyPafToMainWorkspace(true);
      showToast(`委刊單辨識完成！已自動填入 ${filled} 項版位數量至主報價表。`, 'success');
    } else {
      showToast('委刊單辨識完成！請核對後下載 PAF。', 'success');
    }
  } catch (err) {
    console.warn('PAF extraction error:', err);
    showToast('委刊單辨識失敗：請確認網路連線或進階設定中的 Gemini API Key。', 'error');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<span>✨ AI 辨識委刊單並產生 PAF</span>'; }
    if (loadingEl) loadingEl.classList.add('hidden');
  }
}

export function getPafTotals() {
  const pafData = ctx.pafData;
  if (!pafData) {
    return { totalListPrice: 0, totalInternalCost: 0, totalExtCost: 0, projectPriceTaxed: 0, projectPriceUntaxed: 0, estGrossProfitTaxed: 0, estGrossProfitUntaxed: 0, estMarginPct: 0, revUntaxed: 0, commRate: 20, cashRate: 2, lgShareRate: 50, comm: 0, cashDisc: 0, commAndCash: 0, commCashRateSum: 22, extGp: 0, lgShare: 0, wemoShare: 0, totalActualExpense: 0, wemoInv: 0, projectGp: 0, projectMarginPct: 0 };
  }
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  const totalListPrice = pafData.items.reduce((s, it) => s + Math.round((Number(it.qty) || 0) * (Number(it.unitListPrice) || 0)), 0);
  const totalInternalCost = pafData.items.reduce((s, it) => s + Math.round((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0)), 0);
  const totalExtCost = pafData.items.reduce((s, it) => s + Math.round((Number(it.qty) || 0) * (Number(it.extUnitCost) || 0)), 0);

  const projectPriceTaxed = Math.round(Number(pafData.projectPriceTaxed) || 0);
  const projectPriceUntaxed = Math.round(projectPriceTaxed / (1 + taxRate));
  const estGrossProfitTaxed = projectPriceTaxed - totalInternalCost;
  const estGrossProfitUntaxed = projectPriceUntaxed - totalInternalCost;
  const estMarginPct = projectPriceUntaxed > 0 ? (estGrossProfitUntaxed / projectPriceUntaxed) * 100 : 0;

  const revUntaxed = Math.round(Number(pafData.revUntaxed) || projectPriceUntaxed || 0);
  const commRate = Number(pafData.commRate ?? 20);
  const cashRate = Number(pafData.cashRate ?? 2);
  const lgShareRate = Number(pafData.lgShareRate ?? 50);
  const comm = Math.round(revUntaxed * (commRate / 100));
  const cashDisc = Math.round((revUntaxed - comm) * (cashRate / 100));
  const commAndCash = comm + cashDisc;
  const commCashRateSum = Number((commRate + cashRate).toFixed(1));
  const extGp = revUntaxed - commAndCash - totalExtCost;
  const lgShare = Math.round(extGp * (lgShareRate / 100));
  const wemoShare = Math.round(extGp * ((100 - lgShareRate) / 100));
  const totalActualExpense = comm + cashDisc + totalInternalCost + lgShare;
  const wemoInv = totalExtCost + wemoShare;
  const projectGp = revUntaxed - totalActualExpense;
  const projectMarginPct = revUntaxed > 0 ? (projectGp / revUntaxed) * 100 : 0;

  return { totalListPrice, totalInternalCost, totalExtCost, projectPriceTaxed, projectPriceUntaxed, estGrossProfitTaxed, estGrossProfitUntaxed, estMarginPct, revUntaxed, commRate, cashRate, lgShareRate, comm, cashDisc, commAndCash, commCashRateSum, extGp, lgShare, wemoShare, totalActualExpense, wemoInv, projectGp, projectMarginPct };
}

export function applyPafToMainWorkspace(silent = false) {
  const pafData = ctx.pafData;
  const state = ctx.state;
  if (!pafData || !Array.isArray(pafData.items)) return 0;
  const totals = getPafTotals();

  if (pafData.projectName) state.projectName = pafData.projectName;
  if (pafData.partner && !pafData.partner.includes('（請填寫')) state.clientName = pafData.partner;

  const dateMatches = String(pafData.schedule || '').match(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g);
  if (dateMatches && dateMatches.length >= 2) {
    const toIso = (s) => { const [y, m, d] = s.replace(/\//g, '-').split('-'); return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };
    state.startDate = toIso(dateMatches[0]);
    state.endDate = toIso(dateMatches[1]);
  }
  if (totals.projectPriceTaxed > 0) {
    state.pricingMode = 'manual';
    state.manualPriceTaxed = totals.projectPriceTaxed;
    state.manualPrice = totals.projectPriceUntaxed;
  }

  state.items = state.items.filter(it => !it.isCustomItem);
  state.items.forEach(it => { it.qty = 0; it.duration = 1; it.isBonus = false; });

  let totalFilled = 0;
  pafData.items.forEach((it, idx) => {
    const qty = Math.max(0, Number(it.qty) || 0);
    if (qty <= 0) return;
    const isBonus = String(it.name || '').includes('贈');
    const matchedCat = findCatalogItem(it.name, it.matchedCatalogId);
    const target = matchedCat ? state.items.find(s => s.id === matchedCat.id) : null;
    if (target) {
      target.qty = (Number(target.qty) || 0) + qty;
      target.duration = parseDurationForItem(it.durationText, target);
      if (Number(it.unitListPrice) > 0) target.listPrice = Number(it.unitListPrice);
      target.isBonus = target.isBonus || isBonus;
    } else {
      const unitQty = it.unit || '式';
      state.items.push({
        id: `paf_custom_${Date.now()}_${idx}`, enabled: true, category: '客製/其他',
        name: it.name || '委刊單項目', unitQty, unitTime: '次', unit: `次/${unitQty}`,
        listPrice: Math.max(0, Number(it.unitListPrice) || 0), costType: 'fixed',
        intProd: Math.max(0, Number(it.internalUnitCost) || 0), intLabor: 0, extProd: 0,
        isOnline: false, tiers: [], qty, duration: parseDurationForItem(it.durationText, null),
        customIntProd: null, customIntLabor: null, customExtProd: null, isBonus, isCustomItem: true,
      });
    }
    totalFilled++;
  });

  markDirty();
  ctx.renderAll();
  if (!silent) showToast(`已同步填入 ${totalFilled} 項版位數量與專案資訊至主報價表！`, 'success');
  return totalFilled;
}

export function updatePafField(field, val) { if (!ctx.pafData) return; ctx.pafData[field] = val; renderPafSummaryAndTable(); }
export function updatePafPriceField(val) {
  if (!ctx.pafData) return;
  const num = Math.max(0, Math.round(Number(val) || 0));
  const taxRate = (Number(ctx.appConfig.rules.split.taxRate) || 5) / 100;
  if (ctx.pafData.pafMode === 'agency') { ctx.pafData.revUntaxed = num; ctx.pafData.projectPriceTaxed = Math.round(num * (1 + taxRate)); }
  else { ctx.pafData.projectPriceTaxed = num; ctx.pafData.revUntaxed = Math.round(num / (1 + taxRate)); }
  renderPafSummaryAndTable();
}
export function updatePafItemField(idx, field, val) {
  if (!ctx.pafData || !ctx.pafData.items[idx]) return;
  if (['qty', 'unitListPrice', 'extUnitCost', 'internalUnitCost'].includes(field)) ctx.pafData.items[idx][field] = Math.max(0, Number(val) || 0);
  else ctx.pafData.items[idx][field] = val;
  renderPafEditor();
}
export function addPafItemRow() {
  if (!ctx.pafData) return;
  ctx.pafData.items.push({ name: '新租車項目', category: '車體', qty: 1, durationText: '1個月', unit: '式', unitListPrice: 0, extUnitCost: 0, internalUnitCost: 0, matchedCatalogId: '', milestoneDate: '【請確認實際執行日期】' });
  renderPafEditor();
}
export function removePafItemRow(idx) { if (!ctx.pafData) return; ctx.pafData.items.splice(idx, 1); renderPafEditor(); }

export function renderPafEditor() {
  const pafData = ctx.pafData;
  if (!pafData) return;
  const isAgency = pafData.pafMode === 'agency';
  const setVal = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };

  const lblProj = document.getElementById('paf-label-projectName');
  if (lblProj) lblProj.textContent = isAgency ? '專案名稱（自動補上 LINE GO代銷_）' : '專案名稱（自動補上 租車_）';
  const lblPrice = document.getElementById('paf-label-price');
  if (lblPrice) lblPrice.textContent = isAgency ? '(1) 委刊收入（未稅 NT$）' : '專案價（含稅 NT$）';

  setVal('paf-field-projectName', pafData.projectName);
  setVal('paf-field-handler', pafData.handler);
  setVal('paf-field-partner', pafData.partner);
  setVal('paf-field-schedule', pafData.schedule);
  setVal('paf-field-price', isAgency ? pafData.revUntaxed : pafData.projectPriceTaxed);
  setVal('paf-field-commRate', pafData.commRate ?? 20);
  setVal('paf-field-cashRate', pafData.cashRate ?? 2);
  setVal('paf-field-lgShareRate', pafData.lgShareRate ?? 50);

  document.getElementById('paf-agency-params-bar')?.classList.toggle('hidden', !isAgency);
  document.querySelectorAll('.paf-agency-col').forEach(el => el.classList.toggle('hidden', !isAgency));

  const tbody = document.getElementById('paf-items-tbody');
  if (tbody) {
    tbody.innerHTML = pafData.items.map((it, idx) => {
      const listSub = (Number(it.qty) || 0) * (Number(it.unitListPrice) || 0);
      const extSub = (Number(it.qty) || 0) * (Number(it.extUnitCost) || 0);
      const costSub = (Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0);
      return `
        <tr class="hover:bg-slate-50/70">
          <td class="py-1.5 px-2"><input type="text" value="${escapeHtml(it.name)}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white outline-none" onchange="updatePafItemField(${idx}, 'name', this.value)" /></td>
          <td class="py-1.5 px-2"><input type="number" min="0" value="${it.qty}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white text-right outline-none" onchange="updatePafItemField(${idx}, 'qty', this.value)" /></td>
          <td class="py-1.5 px-2"><input type="text" value="${escapeHtml(it.durationText)}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white outline-none" onchange="updatePafItemField(${idx}, 'durationText', this.value)" /></td>
          <td class="py-1.5 px-2"><input type="text" value="${escapeHtml(it.unit)}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white text-center outline-none" onchange="updatePafItemField(${idx}, 'unit', this.value)" /></td>
          <td class="py-1.5 px-2"><input type="number" min="0" value="${it.unitListPrice}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white text-right outline-none" onchange="updatePafItemField(${idx}, 'unitListPrice', this.value)" /></td>
          <td class="py-1.5 px-2 text-right font-semibold text-slate-700 whitespace-nowrap">$${fmt(listSub)}</td>
          <td class="paf-agency-col ${isAgency ? '' : 'hidden'} py-1.5 px-2 bg-indigo-50/40"><input type="number" min="0" step="0.1" value="${it.extUnitCost || 0}" class="w-full px-2 py-1 rounded border border-indigo-300 bg-white text-right font-bold text-indigo-900 outline-none" onchange="updatePafItemField(${idx}, 'extUnitCost', this.value)" /></td>
          <td class="paf-agency-col ${isAgency ? '' : 'hidden'} py-1.5 px-2 text-right font-bold text-indigo-900 bg-indigo-50/40 whitespace-nowrap">$${fmt(extSub)}</td>
          <td class="py-1.5 px-2 bg-amber-50/40"><input type="number" min="0" step="0.1" value="${it.internalUnitCost}" class="w-full px-2 py-1 rounded border border-amber-300 bg-white text-right font-bold text-amber-900 outline-none" onchange="updatePafItemField(${idx}, 'internalUnitCost', this.value)" /></td>
          <td class="py-1.5 px-2 text-right font-bold text-amber-900 bg-amber-50/40 whitespace-nowrap">$${fmt(costSub)}</td>
          <td class="py-1.5 px-2"><input type="text" value="${escapeHtml(it.milestoneDate)}" class="w-full px-2 py-1 rounded border border-slate-200 bg-white outline-none" onchange="updatePafItemField(${idx}, 'milestoneDate', this.value)" /></td>
          <td class="py-1.5 px-2 text-center"><button onclick="removePafItemRow(${idx})" class="text-slate-400 hover:text-rose-600 font-bold text-sm">&times;</button></td>
        </tr>
      `;
    }).join('');
  }
  renderPafSummaryAndTable();
  const btnDoc = document.getElementById('btn-download-paf-doc'); if (btnDoc) btnDoc.disabled = false;
  const btnSync = document.getElementById('btn-sync-paf-to-main'); if (btnSync) btnSync.disabled = false;
}

export function renderPafSummaryAndTable() {
  const t = getPafTotals();
  const pafData = ctx.pafData;
  const isAgency = pafData && pafData.pafMode === 'agency';
  const sumEl = document.getElementById('paf-financial-summary');
  const titleEl = document.getElementById('paf-screenshot-title');

  if (titleEl) titleEl.textContent = isAgency ? '📸 對外／對內收支明細表（乾淨版，可直接截圖貼入 LINE GO PAF）' : '📸 收支細節結算表（乾淨版，可直接截圖貼入 PAF）';

  if (sumEl) {
    sumEl.innerHTML = isAgency ? `
      <div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200"><div class="text-[11px] text-emerald-800 font-medium">(1) 委刊收入（未稅）</div><div class="text-lg font-extrabold text-emerald-900 mt-0.5">$${fmt(t.revUntaxed)}</div><div class="text-[10px] text-emerald-700">WeMo 開發票金額：$${fmt(t.wemoInv)}</div></div>
      <div class="p-3 rounded-xl bg-amber-50/70 border border-amber-200"><div class="text-[11px] text-amber-800 font-medium">(2) 實際支出（未稅）</div><div class="text-lg font-extrabold text-amber-900 mt-0.5">$${fmt(t.totalActualExpense)}</div><div class="text-[10px] text-amber-700">退傭現折 $${fmt(t.commAndCash)} + 製作 $${fmt(t.totalInternalCost)} + LG分潤 $${fmt(t.lgShare)}</div></div>
      <div class="p-3 rounded-xl bg-violet-50/70 border border-violet-200"><div class="text-[11px] text-violet-800 font-medium">(1)-(2) 專案毛利</div><div class="text-lg font-extrabold ${t.projectGp < 0 ? 'text-rose-600' : 'text-violet-900'} mt-0.5">$${fmt(t.projectGp)}</div><div class="text-[10px] text-violet-700">驗算：$${fmt(t.wemoInv)} - $${fmt(t.totalInternalCost)} = $${fmt(t.wemoInv - t.totalInternalCost)}</div></div>
      <div class="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200"><div class="text-[11px] text-indigo-800 font-medium">專案毛利率</div><div class="text-lg font-extrabold ${t.projectMarginPct < 35 ? 'text-rose-600' : 'text-indigo-900'} mt-0.5">${Math.round(t.projectMarginPct)}%</div><div class="text-[10px] text-indigo-700">精確 ${fmtDec(t.projectMarginPct, 1)}%</div></div>
    ` : `
      <div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200"><div class="text-[11px] text-emerald-800 font-medium">總收入（含稅）</div><div class="text-lg font-extrabold text-emerald-900 mt-0.5">$${fmt(t.projectPriceTaxed)}</div><div class="text-[10px] text-emerald-700">專案價（未稅）：$${fmt(t.projectPriceUntaxed)}</div></div>
      <div class="p-3 rounded-xl bg-amber-50/70 border border-amber-200"><div class="text-[11px] text-amber-800 font-medium">預估總支出（含稅）</div><div class="text-lg font-extrabold text-amber-900 mt-0.5">$${fmt(t.totalInternalCost)}</div><div class="text-[10px] text-amber-700">牌價總計（未稅）：$${fmt(t.totalListPrice)}</div></div>
      <div class="p-3 rounded-xl bg-violet-50/70 border border-violet-200"><div class="text-[11px] text-violet-800 font-medium">預估營收毛利（含稅）</div><div class="text-lg font-extrabold ${t.estGrossProfitTaxed < 0 ? 'text-rose-600' : 'text-violet-900'} mt-0.5">$${fmt(t.estGrossProfitTaxed)}</div><div class="text-[10px] text-violet-700">未稅毛利：$${fmt(t.estGrossProfitUntaxed)}</div></div>
      <div class="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200"><div class="text-[11px] text-indigo-800 font-medium">預估毛利率（未稅口徑）</div><div class="text-lg font-extrabold ${t.estMarginPct < 35 ? 'text-rose-600' : 'text-indigo-900'} mt-0.5">${fmtDec(t.estMarginPct, 1)}%</div><div class="text-[10px] text-indigo-700">未稅毛利 ÷ 專案價(未稅)</div></div>
    `;
  }

  const wrap = document.getElementById('paf-screenshot-table-wrap');
  if (!wrap || !pafData) return;
  if (isAgency) {
    const extRows = pafData.items.map(it => `<tr class="border-b border-slate-200"><td class="py-1.5 px-2.5 border-r border-slate-200">${escapeHtml(it.name)}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-center">${escapeHtml(it.category || '車體')}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-right">${fmt(it.qty)}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-right">NT$${fmt(it.extUnitCost || 0)}</td><td class="py-1.5 px-2.5 text-right font-semibold">NT$${fmt((Number(it.qty) || 0) * (Number(it.extUnitCost) || 0))}</td></tr>`).join('');
    const intRows = pafData.items.map(it => `<tr class="border-b border-slate-200"><td class="py-1.5 px-2.5 border-r border-slate-200">${escapeHtml(it.name)}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-center">${escapeHtml(it.category || '車體')}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-right">${fmt(it.qty)}</td><td class="py-1.5 px-2.5 border-r border-slate-200 text-right">NT$${fmt(it.internalUnitCost || 0)}</td><td class="py-1.5 px-2.5 text-right font-semibold">NT$${fmt((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0))}</td></tr>`).join('');
    wrap.innerHTML = `<div class="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs tabular-nums text-slate-900"><div><div class="inline-block px-3 py-0.5 bg-yellow-300 font-bold border border-slate-300 border-b-0">對外</div><table class="w-full border-collapse border border-slate-300"><thead><tr class="bg-slate-100 border-b border-slate-300 text-center font-bold"><th class="py-1.5 px-2.5 border-r border-slate-200">項目</th><th class="py-1.5 px-2.5 border-r border-slate-200">渠道</th><th class="py-1.5 px-2.5 border-r border-slate-200">數量</th><th class="py-1.5 px-2.5 border-r border-slate-200">對外單價</th><th class="py-1.5 px-2.5">小計</th></tr></thead><tbody>${extRows}<tr class="bg-slate-50 font-bold"><td colspan="4" class="py-1.5 px-2.5 border-r border-slate-200 text-right">對外製作費總計（未稅）</td><td class="py-1.5 px-2.5 text-right">NT$${fmt(t.totalExtCost)}</td></tr></tbody></table></div><div><div class="inline-block px-3 py-0.5 bg-yellow-300 font-bold border border-slate-300 border-b-0">對內</div><table class="w-full border-collapse border border-slate-300"><thead><tr class="bg-slate-100 border-b border-slate-300 text-center font-bold"><th class="py-1.5 px-2.5 border-r border-slate-200">項目</th><th class="py-1.5 px-2.5 border-r border-slate-200">渠道</th><th class="py-1.5 px-2.5 border-r border-slate-200">數量</th><th class="py-1.5 px-2.5 border-r border-slate-200">內部單價</th><th class="py-1.5 px-2.5">小計</th></tr></thead><tbody>${intRows}<tr class="bg-slate-50 font-bold"><td colspan="4" class="py-1.5 px-2.5 border-r border-slate-200 text-right">對內製作費總計（未稅）</td><td class="py-1.5 px-2.5 text-right">NT$${fmt(t.totalInternalCost)}</td></tr></tbody></table></div></div>`;
  } else {
    const rowsHtml = pafData.items.map(it => `<tr class="border-b border-slate-200"><td class="py-2 px-3 border-r border-slate-200 font-medium">${escapeHtml(it.name)}</td><td class="py-2 px-3 border-r border-slate-200 text-right">${fmt(it.qty)}</td><td class="py-2 px-3 border-r border-slate-200 text-center">${escapeHtml(it.durationText)}</td><td class="py-2 px-3 border-r border-slate-200 text-center">${escapeHtml(it.unit)}</td><td class="py-2 px-3 border-r border-slate-200 text-right">$${fmt(it.unitListPrice)}</td><td class="py-2 px-3 border-r border-slate-200 text-right">$${fmt((Number(it.qty) || 0) * (Number(it.unitListPrice) || 0))}</td><td class="py-2 px-3 border-r border-slate-200 text-right">$${fmt(it.internalUnitCost)}</td><td class="py-2 px-3 text-right">$${fmt((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0))}</td></tr>`).join('');
    wrap.innerHTML = `<table class="w-full text-xs border-collapse border border-slate-300 tabular-nums text-slate-900"><thead><tr class="bg-slate-100/90 border-b border-slate-300 font-bold text-center"><th class="py-2.5 px-3 border-r border-slate-200">項目</th><th class="py-2.5 px-3 border-r border-slate-200">數量</th><th class="py-2.5 px-3 border-r border-slate-200">走期</th><th class="py-2.5 px-3 border-r border-slate-200">單位</th><th class="py-2.5 px-3 border-r border-slate-200">單位牌價</th><th class="py-2.5 px-3 border-r border-slate-200">各項牌價小計</th><th class="py-2.5 px-3 border-r border-slate-200">內部單位成本</th><th class="py-2.5 px-3">內部各項成本小計</th></tr></thead><tbody>${rowsHtml}<tr class="border-b border-slate-200 font-bold"><td colspan="5" class="py-2 px-3 border-r border-slate-200">總計（未稅）</td><td class="py-2 px-3 border-r border-slate-200 text-right line-through text-slate-500">$${fmt(t.totalListPrice)}</td><td class="py-2 px-3 border-r border-slate-200"></td><td class="py-2 px-3 text-right">$${fmt(t.totalInternalCost)}</td></tr><tr class="border-b border-slate-200"><td colspan="4" class="py-2 px-3 border-r border-slate-200">稅金</td><td class="py-2 px-3 border-r border-slate-200 font-bold text-center bg-amber-100/90">專案價(未稅)</td><td class="py-2 px-3 border-r border-slate-200 font-bold text-right bg-amber-100/90">$${fmt(t.projectPriceUntaxed)}</td><td class="py-2 px-3 border-r border-slate-200 font-semibold text-center bg-slate-50">預估毛利率</td><td class="py-2 px-3 font-bold text-right text-emerald-700 bg-slate-50">${fmtDec(t.estMarginPct, 1)}%</td></tr><tr><td colspan="4" class="py-2 px-3 border-r border-slate-200"></td><td class="py-2 px-3 border-r border-slate-200 font-bold text-center bg-amber-100/90">專案價(含稅)</td><td class="py-2 px-3 border-r border-slate-200 font-bold text-right">$${fmt(t.projectPriceTaxed)}</td><td colspan="2" class="py-2 px-3"></td></tr></tbody></table>`;
  }
}

export function downloadPafWordDoc() {
  const pafData = ctx.pafData;
  if (!pafData) return;
  const t = getPafTotals();
  const esc = escapeHtml;
  const isAgency = pafData.pafMode === 'agency';

  let scheduleFormattedHtml = `<span class="hl">${esc(pafData.schedule)}</span>`;
  const schedParts = String(pafData.schedule || '').split(/\s+to\s+/i);
  if (schedParts.length === 2) {
    scheduleFormattedHtml = isAgency
      ? `<span class="hl">${esc(schedParts[0].trim())}</span><span class="hl"> to </span><span class="hl">${esc(schedParts[1].trim())}</span>`
      : `<span class="chip">${esc(schedParts[0].trim())}</span><span class="hl"> to </span><span class="chip">${esc(schedParts[1].trim())}</span>`;
  }

  const milestoneLinesHtml = pafData.items.map(it => {
    const dateStr = esc(it.milestoneDate || '【請確認實際執行日期】');
    const dateHtml = dateStr.includes('【') ? `<span class="placeholder-inline">${dateStr}</span>` : `<span class="hl">${dateStr}</span>`;
    const titleStr = isAgency ? `${esc(it.name)}(${fmt(it.qty)}${esc(it.unit)})` : `${esc(it.name)} ${fmt(it.qty)} ${esc(it.unit)}`;
    return `<li class="li-milestone"><span class="hl">${titleStr}</span><br/><span class="hl">走期：</span>${dateHtml}</li>`;
  }).join('');

  let bodyInnerHtml = '';

  const agencyExtRowsHtml = pafData.items.map(it => {
    const sub = Math.round((Number(it.qty) || 0) * (Number(it.extUnitCost) || 0));
    return `<tr>
      <td>${esc(it.name)}</td>
      <td class="tc">${esc(it.category || '車體')}</td>
      <td class="tr">${fmt(it.qty)}</td>
      <td class="tr">NT$${fmt(it.extUnitCost || 0)}</td>
      <td class="tr b">NT$${fmt(sub)}</td>
    </tr>`;
  }).join('');

  const agencyIntRowsHtml = pafData.items.map(it => {
    const sub = Math.round((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0));
    return `<tr>
      <td>${esc(it.name)}</td>
      <td class="tc">${esc(it.category || '車體')}</td>
      <td class="tr">${fmt(it.qty)}</td>
      <td class="tr">NT$${fmt(it.internalUnitCost || 0)}</td>
      <td class="tr b">NT$${fmt(sub)}</td>
    </tr>`;
  }).join('');

  const agencyTablesHtml = `
    <p class="tbl-label">對外</p>
    <table class="paf-data-table">
      <colgroup><col style="width:36%"/><col style="width:12%"/><col style="width:12%"/><col style="width:20%"/><col style="width:20%"/></colgroup>
      <tr>
        <th width="36%">項目</th><th width="12%">渠道</th><th width="12%">數量</th><th width="20%">對外單價</th><th width="20%">小計</th>
      </tr>
      ${agencyExtRowsHtml}
      <tr class="sum-row"><td colspan="4" class="tr b">對外製作費總計（未稅）</td><td class="tr b">NT$${fmt(t.totalExtCost)}</td></tr>
    </table>
    <p class="tbl-label">對內</p>
    <table class="paf-data-table">
      <colgroup><col style="width:36%"/><col style="width:12%"/><col style="width:12%"/><col style="width:20%"/><col style="width:20%"/></colgroup>
      <tr>
        <th width="36%">項目</th><th width="12%">渠道</th><th width="12%">數量</th><th width="20%">內部單價</th><th width="20%">小計</th>
      </tr>
      ${agencyIntRowsHtml}
      <tr class="sum-row"><td colspan="4" class="tr b">對內製作費總計（未稅）</td><td class="tr b">NT$${fmt(t.totalInternalCost)}</td></tr>
    </table>
  `;

  const directRowsHtml = pafData.items.map(it => {
    const listSub = Math.round((Number(it.qty) || 0) * (Number(it.unitListPrice) || 0));
    const costSub = Math.round((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0));
    return `<tr>
      <td class="b">${esc(it.name)}</td>
      <td class="tr">${fmt(it.qty)}</td>
      <td class="tc">${esc(it.durationText)}</td>
      <td class="tc">${esc(it.unit)}</td>
      <td class="tr">$${fmt(it.unitListPrice)}</td>
      <td class="tr">$${fmt(listSub)}</td>
      <td class="tr">$${fmt(it.internalUnitCost)}</td>
      <td class="tr">$${fmt(costSub)}</td>
    </tr>`;
  }).join('');

  const directTableHtml = `
    <table class="paf-data-table">
      <colgroup>
        <col style="width:13%"/><col style="width:5%"/><col style="width:32%"/><col style="width:5%"/>
        <col style="width:11%"/><col style="width:12%"/><col style="width:11%"/><col style="width:11%"/>
      </colgroup>
      <tr>
        <th width="13%">項目</th><th width="5%">數量</th><th width="32%">走期</th><th width="5%">單位</th>
        <th width="11%">單位牌價</th><th width="12%">各項牌價小計</th><th width="11%">內部單位成本</th><th width="11%">內部各項成本小計</th>
      </tr>
      ${directRowsHtml}
      <tr class="b">
        <td colspan="5">總計（未稅）</td>
        <td class="tr strike">$${fmt(t.totalListPrice)}</td>
        <td></td>
        <td class="tr">$${fmt(t.totalInternalCost)}</td>
      </tr>
      <tr>
        <td colspan="4">稅金</td>
        <td class="tc b bg-amber">專案價(未稅)</td>
        <td class="tr b bg-amber">$${fmt(t.projectPriceUntaxed)}</td>
        <td class="tc b bg-gray">預估毛利率</td>
        <td class="tr b bg-gray txt-green">${fmtDec(t.estMarginPct, 1)}%</td>
      </tr>
      <tr>
        <td colspan="4"></td>
        <td class="tc b bg-amber">專案價(含稅)</td>
        <td class="tr b">$${fmt(t.projectPriceTaxed)}</td>
        <td colspan="2"></td>
      </tr>
    </table>
  `;

  if (isAgency) {
    const marginPctRound = Math.round(t.projectMarginPct);
    bodyInnerHtml = `
      <ul class="ul-lv1">
        <li class="li-lv1"><span class="hl">專案名稱：${esc(pafData.projectName)}</span><ul class="ul-lv2"><li class="li-lv2">本專案是年度第幾次送簽：<span class="chip">1</span></li><li class="li-lv2">非初次送簽，請附上前次送簽連結：無</li><li class="li-lv2">重新送簽原因：無</li></ul></li>
        <li class="li-lv1">專案類別：<span class="chip">收入</span><ul class="ul-lv2"><li class="li-lv2">若為其他，請說明：無</li></ul></li>
        <li class="li-lv1">專案金額<ul class="ul-lv2">
          <li class="li-lv2"><span class="hl">(1) 委刊收入：</span>$${fmt(t.revUntaxed)} (未稅)</li>
          <li class="li-lv2"><span class="hl">(2) 實際支出：</span>$${fmt(t.totalActualExpense)} (未稅)<ul class="ul-lv3-sq">
            <li class="li-lv3"><span class="hl">代理商退傭：</span>$${fmt(t.comm)} (未稅)</li>
            <li class="li-lv3"><span class="hl">代理商現折：</span>$${fmt(t.cashDisc)} (未稅)</li>
            <li class="li-lv3"><span class="hl">媒體製作費：</span>$${fmt(t.totalInternalCost)} (未稅)</li>
            <li class="li-lv3"><span class="hl">LINE GO 分潤：</span>$${fmt(t.lgShare)} (未稅)</li>
          </ul></li>
          <li class="li-lv2"><span class="hl">(1)-(2) 專案毛利：</span>$${fmt(t.projectGp)}</li>
          <li class="li-lv2"><span class="hl"><b>專案毛利率 =$${fmt(t.projectGp)}/$${fmt(t.revUntaxed)}=${marginPctRound}%</b></span></li>
        </ul></li>
      </ul>
      ${agencyTablesHtml}
      <p class="sheet-link-line">表單連結: <span class="placeholder-inline">【請補上 [業務] BD委刊出刊/業績結算表連結】</span></p>
      <ul class="ul-lv1"><li class="li-lv1">是否在年度預算規劃內：<span class="chip">是</span></li>
        <li class="li-lv1"><span class="hl">專案細節：</span><ol class="ol-detail">
          <li class="li-detail"><span class="hl">專案目的 Objective 說明：拓展WeMo企業租車專案營收</span></li>
          <li class="li-detail"><span class="hl">合作對象：${esc(pafData.partner)}</span></li>
          <li class="li-detail"><span class="hl">時程起訖：</span>${scheduleFormattedHtml}</li>
          <li class="li-detail"><span class="hl">時程對應 Milestone 說明：</span><ul class="ul-milestone">${milestoneLinesHtml}</ul></li>
          <li class="li-detail"><span class="hl">專案資料夾：</span><span class="placeholder-inline">【請補上 Google Drive 專案資料夾連結】</span></li>
        </ol></li>
      </ul>`;
  } else {
    const listLinesHtml = pafData.items.map(it => `<li class="li-bullet-sub"><span class="hl">${esc(it.name)}：${fmt(it.qty)} ${esc(it.unit)} × $${fmt(it.unitListPrice)} = $${fmt((Number(it.qty) || 0) * (Number(it.unitListPrice) || 0))}</span></li>`).join('');
    const costLinesHtml = pafData.items.map(it => `<li class="li-bullet-sub"><span class="hl">${esc(it.name)} ：$${fmt((Number(it.qty) || 0) * (Number(it.internalUnitCost) || 0))}</span></li>`).join('');
    bodyInnerHtml = `
      <ul class="ul-lv1">
        <li class="li-lv1"><span class="hl">專案名稱：${esc(pafData.projectName)}</span><ul class="ul-lv2"><li class="li-lv2">本專案是年度第幾次送簽：<span class="chip">1</span></li><li class="li-lv2">非初次送簽，請附上前次送簽連結：無</li><li class="li-lv2">重新送簽原因：無</li></ul></li>
        <li class="li-lv1">專案類別：<span class="chip">收支並存</span></li>
        <li class="li-lv1">專案金額<ul class="ul-lv2">
          <li class="li-lv2">總收入(含稅)：$${fmt(t.projectPriceTaxed)}</li>
          <li class="li-lv2">預估總支出(含稅)：$${fmt(t.totalInternalCost)}</li>
          <li class="li-lv2">預估營收毛利 (含稅)：$${fmt(t.estGrossProfitTaxed)}</li>
          <li class="li-lv2"><b>預估毛利率：${fmtDec(t.estMarginPct, 1)}%</b></li>
        </ul></li>
      </ul>
      ${directTableHtml}
      <p class="sheet-link-line">表格連結: <span class="placeholder-inline">【請補上 [業務] BD委刊出刊/業績結算表連結】</span></p>
      <ul class="ul-lv1"><li class="li-lv1">是否在年度預算規劃內：<span class="chip">是</span></li>
        <li class="li-lv1"><span class="hl">專案細節：</span><ol class="ol-detail">
          <li class="li-detail"><span class="hl">專案目的 Objective 說明：拓展WeMo企業租車專案營收</span></li>
          <li class="li-detail"><span class="hl">預計成效(ROI)及單位成本說明：</span>
            <p class="p-paren-num"><span class="hl">1)&nbsp;&nbsp;專案總營收（專案價）： $${fmt(t.projectPriceTaxed)}（含稅）</span></p>
            <p class="p-paren-num"><span class="hl">2)&nbsp;&nbsp;租賃項目牌價總計：$${fmt(t.totalListPrice)}（未稅），明細如下：</span></p>
            <ul class="ul-bullet-sub">${listLinesHtml}</ul>
            <p class="p-paren-num"><span class="hl">3)&nbsp;&nbsp;租車總成本（內部＋委外）：$${fmt(t.totalInternalCost)} (此為名目費用，最終將依實際費用計算)</span></p>
            <ul class="ul-bullet-sub">${costLinesHtml}</ul>
            <p class="p-paren-num"><span class="hl"><b>4)&nbsp;&nbsp;預估毛利率：${fmtDec(t.estMarginPct, 1)}%</b></span></p>
          </li>
          <li class="li-detail"><span class="hl">合作對象：${esc(pafData.partner)}</span></li>
          <li class="li-detail"><span class="hl">時程起訖：</span>${scheduleFormattedHtml}</li>
          <li class="li-detail"><span class="hl">時程對應 Milestone 說明：</span><ul class="ul-milestone">${milestoneLinesHtml}</ul></li>
          <li class="li-detail"><span class="hl">專案資料夾：</span><span class="placeholder-inline">【請補上 Google Drive 專案資料夾連結】</span></li>
        </ol></li>
      </ul>`;
  }

  const wordHtml = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8" /><title>[PAF] ${esc(pafData.projectName)}</title><style>@page{size:A4;margin:2.54cm;}body{font-family:Arial,'Microsoft JhengHei',sans-serif;font-size:11pt;line-height:1.45;color:#000;}.paf-title{text-align:center;font-size:14pt;font-weight:bold;margin:0 0 12pt;}.paf-version{text-align:right;font-size:10.5pt;margin:0 0 18pt;}.meta-line{margin:0 0 3pt;}.chip{background:#e8eaed;padding:1pt 5pt;border-radius:3pt;}.hl{background:#fff2cc;}.placeholder-box{border:1pt dashed #cc0000;color:#cc0000;font-weight:bold;padding:18pt 10pt;text-align:center;margin:10pt 0;}.placeholder-inline{color:#cc0000;font-weight:bold;}.sheet-link-line{margin:2pt 0 2pt 68pt;}table.commeet-table{width:100%;border-collapse:collapse;margin-top:18pt;}table.commeet-table td{border:1pt solid #000;padding:10pt 16pt;}p.tbl-label{display:inline-block;background:#fde047;font-weight:bold;padding:1.5pt 6pt;margin:6pt 0 0 0;border:0.75pt solid #cbd5e1;border-bottom:none;font-size:8.5pt;}table.paf-data-table{width:100%;table-layout:fixed;border-collapse:collapse;margin:4pt 0 8pt 0;font-size:8.5pt;line-height:1.25;page-break-inside:avoid;}table.paf-data-table tr{page-break-inside:avoid;}table.paf-data-table th{background:#f1f5f9;border:0.75pt solid #cbd5e1;padding:3pt 3.5pt;text-align:center;font-weight:bold;color:#1e293b;}table.paf-data-table td{border:0.75pt solid #cbd5e1;padding:2.5pt 3.5pt;vertical-align:middle;word-wrap:break-word;}table.paf-data-table tr.sum-row td{background:#f8fafc;}.tc{text-align:center;}.tr{text-align:right;}.b{font-weight:bold;}.strike{text-decoration:line-through;color:#64748b;}.bg-amber{background:#fef3c7;}.bg-gray{background:#f8fafc;}.txt-green{color:#047857;}</style></head><body><p class="paf-title">[WeMo] Project Approval Form</p><p class="paf-version">版次：${esc(pafData.version)}</p><p class="meta-line">承辦單位：<span class="chip">${esc(pafData.department)}</span></p><p class="meta-line">承辦人：${esc(pafData.handler)}</p>${bodyInnerHtml}<table class="commeet-table"><tr><td><p style="text-align:center;font-weight:bold;">備註說明（請詳讀）</p><ol><li>檔案名稱最後會編輯成：[PAF] 專案名稱_EA20XXXXXX-XXX</li><li>請截圖此備註說明之上的內容放在COMMEET費用申請單第一個項目的附檔處</li><li>請將專案名稱、此張PAF網址、專案細節(黃底處)放到 COMMEET申請單中</li></ol></td></tr></table></body></html>`;

  const safeProj = String(pafData.projectName || '專案').replace(/[\\/:*?"<>|]/g, '_');
  const blob = new Blob(['\ufeff', wordHtml], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `[PAF] ${safeProj}_EA20XXXXXX-XXXX.doc`;
  a.click();
  URL.revokeObjectURL(url);
  showToast(`已下載 [PAF] ${safeProj}_EA20XXXXXX-XXXX.doc`, 'success');
}
