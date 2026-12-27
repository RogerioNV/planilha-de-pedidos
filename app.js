(function () {
  'use strict';

  const STORAGE_KEY = 'planilha_de_pedidos_pwa_v1';
  const INSTALL_DISMISSED_KEY = 'planilha_pedidos_install_dismissed';
  const INITIAL_BLANK_ROWS = 10;
  const EXTRA_ROWS_AFTER_IMPORT = 5;

  // Dados meramente ilustrativos (nenhum dado real do usuário)
  const SAMPLE_ITEMS = [
    { name: 'Produto Exemplo A', qty: 10, price: 25.0 },
    { name: 'Produto Exemplo B', qty: 5, price: 42.5 },
    { name: 'Produto Exemplo C', qty: '', price: 18.0 },
    { name: 'Produto Exemplo D', qty: 2, price: 60.0 },
  ];

  const brl = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });

  const decFmt = new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  function uid() {
    return 'id_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function makeBlankItem(isExtra = true) {
    return { id: uid(), name: '', qty: '', price: '', isExtra };
  }

  function createEmptyItems(count = INITIAL_BLANK_ROWS) {
    const arr = [];
    for (let i = 0; i < count; i++) arr.push(makeBlankItem(true));
    return arr;
  }

  function createDefaultState() {
    const id = uid();
    return {
      activeOrderId: id,
      orders: [
        {
          id,
          title: 'Pedido Geral',
          items: createEmptyItems(INITIAL_BLANK_ROWS),
        },
      ],
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.orders) || parsed.orders.length === 0) {
        return createDefaultState();
      }
      return parsed;
    } catch (_) {
      return createDefaultState();
    }
  }

  let state = loadState();
  let filter = 'all';
  let searchQuery = '';
  let toastTimer = null;
  let saveTimer = null;
  let lastDeleted = null;
  let deferredInstallPrompt = null;

  function getActiveOrder() {
    return state.orders.find((o) => o.id === state.activeOrderId) || state.orders[0];
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const badge = document.getElementById('save-indicator');
      if (badge) {
        badge.textContent = 'Salvo';
        badge.classList.remove('faded');
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => badge.classList.add('faded'), 1300);
      }
    } catch (_) {
      // storage full or unavailable
    }
  }

  function parseNum(value) {
    if (value === '' || value === null || value === undefined) return 0;
    if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, value) : 0;
    let s = String(value).trim().replace(/R\$\s*/i, '').replace(/\s+/g, '');
    if (!s) return 0;
    if (s.includes(',') && s.includes('.')) {
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
        s = s.replace(/\./g, '').replace(',', '.');
      } else {
        s = s.replace(/,/g, '');
      }
    } else if (s.includes(',')) {
      s = s.replace(',', '.');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function isNumericLike(value) {
    const s = String(value ?? '').trim().replace(/R\$\s*/i, '').replace(/\s+/g, '');
    if (!s) return false;
    return /^-?[\d.,]+$/.test(s);
  }

  function formatPriceInput(value) {
    if (value === '' || value === null || value === undefined) return '';
    return decFmt.format(parseNum(value));
  }

  function formatQtyInput(value) {
    if (value === '' || value === null || value === undefined) return '';
    const n = parseNum(value);
    return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
  }

  function isBlankRow(item) {
    return (
      !String(item.name || '').trim() &&
      (item.qty === '' || item.qty === null || item.qty === undefined) &&
      (item.price === '' || item.price === null || item.price === undefined)
    );
  }

  function escapeAttr(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function showToast(msg, actionLabel, onAction) {
    const toast = document.getElementById('toast');
    const msgEl = document.getElementById('toast-msg');
    const actEl = document.getElementById('toast-action');
    msgEl.textContent = msg;
    if (actionLabel && typeof onAction === 'function') {
      actEl.textContent = actionLabel;
      actEl.classList.remove('hidden');
      actEl.onclick = () => {
        onAction();
        toast.classList.add('hidden');
      };
    } else {
      actEl.classList.add('hidden');
      actEl.onclick = null;
    }
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), actionLabel ? 5000 : 2800);
  }

  function computeTotals(order) {
    let totalMoney = 0;
    let totalQty = 0;
    let activeCount = 0;
    let namedCount = 0;
    let blankCount = 0;

    for (const item of order.items) {
      const hasName = Boolean(String(item.name || '').trim());
      const q = parseNum(item.qty);
      const p = parseNum(item.price);
      if (hasName) namedCount++;
      else if (isBlankRow(item)) blankCount++;

      if (q > 0) {
        activeCount++;
        totalQty += q;
        totalMoney += q * p;
      }
    }
    return { totalMoney, totalQty, activeCount, namedCount, blankCount };
  }

  function updateSummaryUI() {
    const order = getActiveOrder();
    const { totalMoney, totalQty, activeCount, namedCount, blankCount } = computeTotals(order);
    const totalStr = brl.format(totalMoney);
    const qtyStr = Number.isInteger(totalQty)
      ? totalQty.toLocaleString('pt-BR')
      : totalQty.toLocaleString('pt-BR', { maximumFractionDigits: 2 });

    document.getElementById('stat-total').textContent = totalStr;
    document.getElementById('stat-qty').textContent = qtyStr;
    document.getElementById('stat-active').textContent = `${activeCount} / ${namedCount}`;
    document.getElementById('tfoot-qty').textContent = qtyStr;
    document.getElementById('tfoot-total').textContent = totalStr;
    document.getElementById('mobile-bar-qty').textContent = qtyStr;
    document.getElementById('mobile-bar-total').textContent = totalStr;

    const subtitle = namedCount === 0
      ? `${blankCount} espaços livres para preencher`
      : `${namedCount} ${namedCount === 1 ? 'produto' : 'produtos'}${blankCount > 0 ? ` · ${blankCount} ${blankCount === 1 ? 'espaço livre' : 'espaços livres'}` : ''}`;
    document.getElementById('header-subtitle').textContent = subtitle;

    const welcomeCard = document.getElementById('welcome-card');
    if (welcomeCard) {
      welcomeCard.classList.toggle('hidden', namedCount > 0);
    }
  }

  function updateOrderSelector() {
    const select = document.getElementById('order-select');
    const active = getActiveOrder();
    select.innerHTML = '';
    for (const o of state.orders) {
      const opt = document.createElement('option');
      opt.value = o.id;
      const { totalMoney } = computeTotals(o);
      opt.textContent = `${o.title} (${brl.format(totalMoney)})`;
      if (o.id === active.id) opt.selected = true;
      select.appendChild(opt);
    }
    document.getElementById('btn-delete-order').classList.toggle('hidden', state.orders.length <= 1);
  }

  function updateFilterButtons() {
    document.querySelectorAll('.filter-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
  }

  function getFilteredItems(order) {
    const q = searchQuery.trim().toLowerCase();
    return order.items
      .map((item, idx) => ({ item, idx }))
      .filter(({ item }) => {
        const qty = parseNum(item.qty);
        const name = String(item.name || '').trim();
        const blank = isBlankRow(item);

        if (q && !name.toLowerCase().includes(q)) return false;
        if (filter === 'active') return qty > 0;
        if (filter === 'empty') return name && qty === 0;
        if (filter === 'blank') return blank || item.isExtra;
        return true;
      });
  }

  function getPlaceholder(order, idx) {
    let n = 0;
    for (let i = 0; i <= idx; i++) {
      if (!String(order.items[i].name || '').trim()) n++;
    }
    return `Novo produto ${n || idx + 1}...`;
  }

  function renderRows() {
    const order = getActiveOrder();
    const rows = getFilteredItems(order);
    const tbody = document.getElementById('table-body');
    const mobileList = document.getElementById('mobile-list');

    if (rows.length === 0) {
      const msg = 'Nenhum item encontrado com esse filtro.';
      tbody.innerHTML = `<tr><td colspan="6" style="padding:32px;text-align:center;color:var(--text-muted);font-size:13px">${msg}</td></tr>`;
      mobileList.innerHTML = `<div class="empty-state">${msg}</div>`;
      updateSummaryUI();
      updateOrderSelector();
      return;
    }

    tbody.innerHTML = rows
      .map(({ item, idx }) => {
        const qty = parseNum(item.qty);
        const price = parseNum(item.price);
        const total = qty * price;
        const blank = isBlankRow(item);
        const ph = getPlaceholder(order, idx);
        return `
          <tr data-row-id="${item.id}">
            <td class="row-index tabular">${idx + 1}</td>
            <td>
              <div class="name-cell">
                <input
                  type="text"
                  data-field="name"
                  data-id="${item.id}"
                  value="${escapeAttr(item.name)}"
                  placeholder="${escapeAttr(ph)}"
                  class="field ${blank ? 'field-extra' : ''}"
                  aria-label="Nome do produto ${idx + 1}"
                />
                ${blank ? '<span class="badge-new">Novo</span>' : ''}
              </div>
            </td>
            <td>
              <div class="qty-stepper">
                <button type="button" class="stepper-btn" data-action="dec" data-id="${item.id}" aria-label="Diminuir quantidade">−</button>
                <input
                  type="text"
                  inputmode="numeric"
                  data-field="qty"
                  data-id="${item.id}"
                  value="${escapeAttr(formatQtyInput(item.qty))}"
                  placeholder="0"
                  class="field qty-input tabular ${blank ? 'field-extra' : ''}"
                  aria-label="Quantidade"
                />
                <button type="button" class="stepper-btn" data-action="inc" data-id="${item.id}" aria-label="Aumentar quantidade">+</button>
              </div>
            </td>
            <td>
              <div class="price-wrap">
                <span class="price-prefix">R$</span>
                <input
                  type="text"
                  inputmode="decimal"
                  data-field="price"
                  data-id="${item.id}"
                  value="${escapeAttr(formatPriceInput(item.price))}"
                  placeholder="0,00"
                  class="field price-input tabular ${blank ? 'field-extra' : ''}"
                  aria-label="Valor unitário"
                />
              </div>
            </td>
            <td class="row-total tabular ${total > 0 ? 'has-value' : ''}" data-total-for="${item.id}">
              ${brl.format(total)}
            </td>
            <td style="text-align:center">
              <button type="button" class="delete-btn" data-action="delete" data-id="${item.id}" title="Remover linha" aria-label="Remover linha">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              </button>
            </td>
          </tr>
        `;
      })
      .join('');

    mobileList.innerHTML = rows
      .map(({ item, idx }) => {
        const qty = parseNum(item.qty);
        const price = parseNum(item.price);
        const total = qty * price;
        const blank = isBlankRow(item);
        const ph = getPlaceholder(order, idx);
        return `
          <article class="item-card ${blank ? 'is-blank' : ''}" data-card-id="${item.id}">
            <div class="item-card-top">
              <span class="item-card-num tabular">${idx + 1}.</span>
              <input
                type="text"
                data-field="name"
                data-id="${item.id}"
                value="${escapeAttr(item.name)}"
                placeholder="${escapeAttr(ph)}"
                class="field ${blank ? 'field-extra' : ''}"
                style="font-weight:600"
                aria-label="Nome do produto ${idx + 1}"
              />
              <button type="button" class="delete-btn" data-action="delete" data-id="${item.id}" aria-label="Remover linha">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
              </button>
            </div>

            <div class="item-card-grid">
              <div>
                <span class="field-label">Quantidade</span>
                <div class="qty-stepper">
                  <button type="button" class="stepper-btn" data-action="dec" data-id="${item.id}" aria-label="Diminuir quantidade">−</button>
                  <input
                    type="text"
                    inputmode="numeric"
                    data-field="qty"
                    data-id="${item.id}"
                    value="${escapeAttr(formatQtyInput(item.qty))}"
                    placeholder="0"
                    class="field qty-input tabular"
                    aria-label="Quantidade"
                  />
                  <button type="button" class="stepper-btn" data-action="inc" data-id="${item.id}" aria-label="Aumentar quantidade">+</button>
                </div>
              </div>

              <div>
                <span class="field-label">Valor unit. (R$)</span>
                <div class="price-wrap">
                  <span class="price-prefix">R$</span>
                  <input
                    type="text"
                    inputmode="decimal"
                    data-field="price"
                    data-id="${item.id}"
                    value="${escapeAttr(formatPriceInput(item.price))}"
                    placeholder="0,00"
                    class="field price-input tabular"
                    aria-label="Valor unitário"
                  />
                </div>
              </div>
            </div>

            <div class="item-card-foot">
              <span>Subtotal do item</span>
              <span class="row-total tabular ${total > 0 ? 'has-value' : ''}" data-total-for="${item.id}">${brl.format(total)}</span>
            </div>
          </article>
        `;
      })
      .join('');

    updateSummaryUI();
    updateOrderSelector();
  }

  function updateRowTotalUI(item) {
    const total = parseNum(item.qty) * parseNum(item.price);
    document.querySelectorAll(`[data-total-for="${item.id}"]`).forEach((el) => {
      el.textContent = brl.format(total);
      el.classList.toggle('has-value', total > 0);
    });
    updateSummaryUI();
    updateOrderSelector();
  }

  function syncField(id, field, value, sourceEl) {
    document.querySelectorAll(`[data-id="${id}"][data-field="${field}"]`).forEach((el) => {
      if (el !== sourceEl) el.value = value;
    });
  }

  function handleInput(e) {
    const target = e.target;
    const id = target.dataset.id;
    const field = target.dataset.field;
    if (!id || !field) return;
    const item = getActiveOrder().items.find((x) => x.id === id);
    if (!item) return;

    if (field === 'name') {
      item.name = target.value;
    } else if (field === 'qty') {
      item.qty = target.value.trim() === '' ? '' : parseNum(target.value);
    } else if (field === 'price') {
      item.price = target.value.trim() === '' ? '' : parseNum(target.value);
    }

    syncField(id, field, target.value, target);
    updateRowTotalUI(item);
    saveState();
  }

  function handleBlur(e) {
    const target = e.target;
    const id = target.dataset.id;
    const field = target.dataset.field;
    if (!id || !field) return;
    const item = getActiveOrder().items.find((x) => x.id === id);
    if (!item) return;

    if (field === 'price') {
      const f = formatPriceInput(item.price);
      target.value = f;
      syncField(id, 'price', f, target);
    } else if (field === 'qty') {
      const f = formatQtyInput(item.qty);
      target.value = f;
      syncField(id, 'qty', f, target);
    }
  }

  function handleClick(e) {
    const btn = e.target.closest('button[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    const action = btn.dataset.action;
    const order = getActiveOrder();
    const idx = order.items.findIndex((x) => x.id === id);
    if (idx === -1) return;
    const item = order.items[idx];

    if (action === 'inc') {
      item.qty = parseNum(item.qty) + 1;
      const str = formatQtyInput(item.qty);
      syncField(id, 'qty', str, null);
      updateRowTotalUI(item);
      saveState();
    } else if (action === 'dec') {
      const next = Math.max(0, parseNum(item.qty) - 1);
      item.qty = next === 0 ? '' : next;
      const str = formatQtyInput(item.qty);
      syncField(id, 'qty', str, null);
      updateRowTotalUI(item);
      saveState();
    } else if (action === 'delete') {
      lastDeleted = { orderId: order.id, item: { ...item }, index: idx };
      order.items.splice(idx, 1);
      saveState();
      renderRows();
      const label = item.name.trim() ? `"${item.name.trim()}" removido.` : 'Espaço removido.';
      showToast(label, 'Desfazer', () => {
        if (!lastDeleted) return;
        const targetOrder = state.orders.find((o) => o.id === lastDeleted.orderId);
        if (targetOrder) {
          targetOrder.items.splice(lastDeleted.index, 0, lastDeleted.item);
          saveState();
          renderRows();
        }
        lastDeleted = null;
      });
    }
  }

  function addBlankRows(count) {
    const order = getActiveOrder();
    for (let i = 0; i < count; i++) order.items.push(makeBlankItem(true));
    saveState();
    if (filter === 'active') {
      filter = 'all';
      updateFilterButtons();
    }
    renderRows();
    showToast(count === 1 ? 'Novo espaço adicionado.' : `${count} novos espaços adicionados.`);

    const firstNew = order.items[order.items.length - count];
    if (firstNew) {
      requestAnimationFrame(() => {
        const isMobile = window.innerWidth < 768;
        const root = document.getElementById(isMobile ? 'mobile-list' : 'table-body');
        const input = root.querySelector(`input[data-id="${firstNew.id}"][data-field="name"]`);
        if (input) {
          input.scrollIntoView({ behavior: 'smooth', block: 'center' });
          if (count === 1) input.focus();
        }
      });
    }
  }

  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      showToast(successMsg);
    } catch (_) {
      showToast('Não foi possível copiar automaticamente.');
    }
  }

  function buildWhatsAppSummary() {
    const order = getActiveOrder();
    const active = order.items.filter((i) => parseNum(i.qty) > 0);
    if (active.length === 0) return null;
    const { totalMoney, totalQty } = computeTotals(order);
    const lines = [`*${order.title}*`, ''];
    for (const item of active) {
      const name = String(item.name || 'Produto sem nome').trim();
      const q = parseNum(item.qty);
      const p = parseNum(item.price);
      lines.push(`• ${q}x ${name} — ${brl.format(p)} = *${brl.format(q * p)}*`);
    }
    lines.push('');
    lines.push(`Volumes: ${totalQty}`);
    lines.push(`*Total geral: ${brl.format(totalMoney)}*`);
    return lines.join('\n');
  }

  function buildDelimited(sep, includeHeader = true) {
    const order = getActiveOrder();
    const lines = [];
    if (includeHeader) lines.push(['Quantidade', 'produto', 'valor', 'total'].join(sep));
    let sum = 0;
    for (const item of order.items) {
      const name = String(item.name || '').trim();
      const q = item.qty === '' ? '' : parseNum(item.qty);
      const p = item.price === '' ? '' : parseNum(item.price);
      if (!name && q === '' && p === '') continue;
      const sub = parseNum(q) * parseNum(p);
      sum += sub;
      const qStr = q === '' ? '' : String(q).replace('.', ',');
      const pStr = p === '' ? '' : String(p).replace('.', ',');
      const sStr = String(Math.round(sub * 100) / 100).replace('.', ',');
      const safeName = sep === ';' && name.includes(';') ? `"${name.replace(/"/g, '""')}"` : name;
      lines.push([qStr, safeName, pStr, sStr].join(sep));
    }
    const totalStr = String(Math.round(sum * 100) / 100).replace('.', ',');
    lines.push(['', '', '', ''].join(sep));
    lines.push(['', '', 'TOTAL', totalStr].join(sep));
    return lines.join('\n');
  }

  function exportCSV() {
    const order = getActiveOrder();
    const csv = '\uFEFF' + buildDelimited(';', true);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = order.title.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'pedidos';
    a.href = url;
    a.download = `planilha_${safeTitle}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Arquivo CSV exportado.');
  }

  // CSV / TSV line parser supporting quoted fields
  function splitDelimitedLine(line, sep) {
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseImportedSpreadsheet(rawText) {
    const lines = rawText
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    if (lines.length === 0) return [];

    // Detect delimiter
    const sample = lines.slice(0, 5).join('\n');
    const tabCount = (sample.match(/\t/g) || []).length;
    const semiCount = (sample.match(/;/g) || []).length;
    const sep = tabCount >= 1 ? '\t' : semiCount >= 1 ? ';' : ',';

    const items = [];
    for (const line of lines) {
      const cols = splitDelimitedLine(line, sep).map((c) => c.replace(/^"|"$/g, '').trim());
      if (cols.every((c) => !c)) continue;

      const joinedLower = cols.join(' ').toLowerCase();
      // Skip header row
      if (
        (joinedLower.includes('quantidade') || joinedLower.includes('qtd')) &&
        (joinedLower.includes('produto') || joinedLower.includes('nome') || joinedLower.includes('item'))
      ) {
        continue;
      }
      // Skip TOTAL summary row
      if (
        cols.some((c) => /^total$/i.test(c)) &&
        cols.filter((c) => c && !/^total$/i.test(c) && isNumericLike(c)).length <= 1
      ) {
        continue;
      }

      let name = '';
      let qty = '';
      let price = '';

      if (cols.length >= 3) {
        const c0 = cols[0];
        const c1 = cols[1];
        const c2 = cols[2];
        // Format A (exact match with user's sheet): Quantidade | Produto | Valor | Total
        if ((c0 === '' || isNumericLike(c0)) && c1 && !isNumericLike(c1)) {
          qty = c0 === '' ? '' : parseNum(c0);
          name = c1;
          price = c2 === '' ? '' : parseNum(c2);
        }
        // Format B: Produto | Quantidade | Valor
        else if (c0 && !isNumericLike(c0)) {
          name = c0;
          qty = c1 === '' ? '' : parseNum(c1);
          price = c2 === '' ? '' : parseNum(c2);
        } else {
          name = c1 || c0;
          qty = isNumericLike(c0) && c0 !== '' ? parseNum(c0) : '';
          price = isNumericLike(c2) && c2 !== '' ? parseNum(c2) : '';
        }
      } else if (cols.length === 2) {
        if (isNumericLike(cols[0]) && !isNumericLike(cols[1])) {
          qty = cols[0] === '' ? '' : parseNum(cols[0]);
          name = cols[1];
        } else {
          name = cols[0];
          price = isNumericLike(cols[1]) ? parseNum(cols[1]) : '';
        }
      } else {
        name = cols[0];
      }

      if (!String(name || '').trim()) continue;
      items.push({ id: uid(), name: name.trim(), qty, price, isExtra: false });
    }
    return items;
  }

  function loadSampleData() {
    const order = getActiveOrder();
    order.items = SAMPLE_ITEMS.map((item) => ({
      id: uid(),
      name: item.name,
      qty: item.qty,
      price: item.price,
      isExtra: false,
    }));
    for (let i = 0; i < EXTRA_ROWS_AFTER_IMPORT; i++) order.items.push(makeBlankItem(true));
    saveState();
    filter = 'all';
    updateFilterButtons();
    renderRows();
    showToast('Exemplo fictício carregado.');
  }

  // Order modal
  let modalMode = 'new';
  function openModal(mode) {
    modalMode = mode;
    const overlay = document.getElementById('modal-overlay');
    const title = document.getElementById('modal-title');
    const desc = document.getElementById('modal-desc');
    const input = document.getElementById('modal-input');
    const copyWrap = document.getElementById('modal-copy-wrap');
    const copyCheck = document.getElementById('modal-copy-qty');

    if (mode === 'new') {
      title.textContent = 'Novo nome / cliente';
      desc.textContent = 'Cria uma nova lista editável mantendo os produtos e preços atuais.';
      input.value = '';
      copyCheck.checked = false;
      copyWrap.classList.remove('hidden');
    } else {
      title.textContent = 'Renomear pedido / cliente';
      desc.textContent = 'Altere o nome exibido para identificar este pedido.';
      input.value = getActiveOrder().title;
      copyWrap.classList.add('hidden');
    }
    overlay.classList.remove('hidden');
    requestAnimationFrame(() => input.focus());
  }

  function closeModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
  }

  // Confirm modal
  let confirmCallback = null;
  function openConfirm(title, desc, onConfirm) {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-desc').textContent = desc;
    confirmCallback = onConfirm;
    document.getElementById('confirm-overlay').classList.remove('hidden');
  }

  function closeConfirm() {
    document.getElementById('confirm-overlay').classList.add('hidden');
    confirmCallback = null;
  }

  // Import modal
  function openImportModal() {
    document.getElementById('import-text').value = '';
    document.getElementById('import-file').value = '';
    document.getElementById('import-overlay').classList.remove('hidden');
  }

  function closeImportModal() {
    document.getElementById('import-overlay').classList.add('hidden');
  }

  // Install / Home screen shortcut handling
  function isStandalone() {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true
    );
  }

  function updateInstallUI() {
    const banner = document.getElementById('install-banner');
    const headerBtn = document.getElementById('btn-install-header');
    const modalPromptBtn = document.getElementById('install-modal-prompt');
    const dismissed = localStorage.getItem(INSTALL_DISMISSED_KEY) === '1';

    if (isStandalone()) {
      banner.classList.add('hidden');
      headerBtn.classList.add('hidden');
      return;
    }

    headerBtn.classList.remove('hidden');
    banner.classList.toggle('hidden', dismissed);
    modalPromptBtn.classList.toggle('hidden', !deferredInstallPrompt);
  }

  async function triggerInstall() {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (outcome === 'accepted') {
        showToast('Atalho adicionado à tela inicial!');
        document.getElementById('install-banner').classList.add('hidden');
      }
      updateInstallUI();
    } else {
      document.getElementById('install-overlay').classList.remove('hidden');
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    localStorage.removeItem(INSTALL_DISMISSED_KEY);
    updateInstallUI();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallUI();
    showToast('App instalado na tela inicial!');
  });

  // Register Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // Events
  const tableBody = document.getElementById('table-body');
  const mobileList = document.getElementById('mobile-list');
  [tableBody, mobileList].forEach((el) => {
    el.addEventListener('input', handleInput);
    el.addEventListener('blur', handleBlur, true);
    el.addEventListener('click', handleClick);
  });

  document.getElementById('btn-add-one').addEventListener('click', () => addBlankRows(1));
  document.getElementById('btn-add-five').addEventListener('click', () => addBlankRows(5));

  document.getElementById('search-input').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderRows();
  });

  document.querySelectorAll('.filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      filter = btn.dataset.filter;
      updateFilterButtons();
      renderRows();
    });
  });

  document.getElementById('order-select').addEventListener('change', (e) => {
    state.activeOrderId = e.target.value;
    saveState();
    renderRows();
  });

  document.getElementById('btn-new-order').addEventListener('click', () => openModal('new'));
  document.getElementById('btn-rename-order').addEventListener('click', () => openModal('rename'));
  document.getElementById('btn-delete-order').addEventListener('click', () => {
    if (state.orders.length <= 1) return;
    const active = getActiveOrder();
    openConfirm(
      `Excluir "${active.title}"?`,
      'Este pedido será removido deste aparelho.',
      () => {
        state.orders = state.orders.filter((o) => o.id !== active.id);
        state.activeOrderId = state.orders[0].id;
        saveState();
        renderRows();
        showToast(`"${active.title}" excluído.`);
      }
    );
  });

  document.getElementById('modal-cancel').addEventListener('click', closeModal);
  document.getElementById('modal-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'modal-overlay') closeModal();
  });
  document.getElementById('modal-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('modal-input').value.trim();
    if (!name) return;
    if (modalMode === 'new') {
      const keepQty = document.getElementById('modal-copy-qty').checked;
      const active = getActiveOrder();
      const created = {
        id: uid(),
        title: name,
        items: active.items.map((it) => ({
          id: uid(),
          name: it.name,
          qty: keepQty ? it.qty : '',
          price: it.price,
          isExtra: it.isExtra,
        })),
      };
      state.orders.push(created);
      state.activeOrderId = created.id;
      saveState();
      renderRows();
      showToast(`Pedido "${name}" criado.`);
    } else {
      getActiveOrder().title = name;
      saveState();
      updateOrderSelector();
      showToast(`Renomeado para "${name}".`);
    }
    closeModal();
  });

  // Import bindings
  document.getElementById('btn-welcome-import').addEventListener('click', openImportModal);
  document.getElementById('btn-welcome-sample').addEventListener('click', loadSampleData);
  document.getElementById('menu-import').addEventListener('click', openImportModal);
  document.getElementById('import-cancel').addEventListener('click', closeImportModal);
  document.getElementById('import-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'import-overlay') closeImportModal();
  });

  document.getElementById('import-file').addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      document.getElementById('import-text').value = String(reader.result || '');
      showToast(`Arquivo "${file.name}" carregado. Toque em Importar agora.`);
    };
    reader.readAsText(file, 'UTF-8');
  });

  document.getElementById('import-confirm').addEventListener('click', () => {
    const raw = document.getElementById('import-text').value;
    const parsed = parseImportedSpreadsheet(raw);
    if (parsed.length === 0) {
      showToast('Nenhum produto válido encontrado no texto.');
      return;
    }
    const replace = document.getElementById('import-replace').checked;
    const order = getActiveOrder();
    if (replace) {
      order.items = [...parsed, ...createEmptyItems(EXTRA_ROWS_AFTER_IMPORT)];
    } else {
      const existingNonBlank = order.items.filter((it) => !isBlankRow(it));
      order.items = [...existingNonBlank, ...parsed, ...createEmptyItems(EXTRA_ROWS_AFTER_IMPORT)];
    }
    saveState();
    filter = 'all';
    searchQuery = '';
    document.getElementById('search-input').value = '';
    updateFilterButtons();
    renderRows();
    closeImportModal();
    showToast(`${parsed.length} ${parsed.length === 1 ? 'produto importado' : 'produtos importados'}!`);
  });

  // Install bindings
  document.getElementById('btn-install-header').addEventListener('click', triggerInstall);
  document.getElementById('btn-install-banner').addEventListener('click', triggerInstall);
  document.getElementById('btn-install-dismiss').addEventListener('click', () => {
    localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    document.getElementById('install-banner').classList.add('hidden');
  });
  document.getElementById('install-modal-prompt').addEventListener('click', () => {
    document.getElementById('install-overlay').classList.add('hidden');
    triggerInstall();
  });
  document.getElementById('install-modal-close').addEventListener('click', () => {
    document.getElementById('install-overlay').classList.add('hidden');
  });
  document.getElementById('install-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'install-overlay') {
      document.getElementById('install-overlay').classList.add('hidden');
    }
  });

  // Confirm bindings
  document.getElementById('confirm-cancel').addEventListener('click', closeConfirm);
  document.getElementById('confirm-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-overlay') closeConfirm();
  });
  document.getElementById('confirm-ok').addEventListener('click', () => {
    if (confirmCallback) confirmCallback();
    closeConfirm();
  });

  // Dropdown menu
  const menuBtn = document.getElementById('btn-menu');
  const menuDropdown = document.getElementById('menu-dropdown');
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !menuDropdown.classList.contains('hidden');
    menuDropdown.classList.toggle('hidden', isOpen);
    menuBtn.setAttribute('aria-expanded', String(!isOpen));
  });
  document.addEventListener('click', () => {
    menuDropdown.classList.add('hidden');
    menuBtn.setAttribute('aria-expanded', 'false');
  });
  menuDropdown.addEventListener('click', () => {
    menuDropdown.classList.add('hidden');
    menuBtn.setAttribute('aria-expanded', 'false');
  });

  const handleCopyWhatsApp = () => {
    const text = buildWhatsAppSummary();
    if (!text) {
      showToast('Nenhum produto com quantidade maior que 0.');
      return;
    }
    copyText(text, 'Resumo copiado! Só colar no WhatsApp.');
  };
  document.getElementById('btn-copy-whatsapp').addEventListener('click', handleCopyWhatsApp);
  document.getElementById('btn-copy-whatsapp-mobile').addEventListener('click', handleCopyWhatsApp);

  document.getElementById('menu-export-csv').addEventListener('click', exportCSV);
  document.getElementById('menu-copy-tsv').addEventListener('click', () => {
    copyText(buildDelimited('\t', true), 'Tabela copiada! Só colar no Google Sheets.');
  });
  document.getElementById('menu-load-sample').addEventListener('click', loadSampleData);

  document.getElementById('menu-zero-qty').addEventListener('click', () => {
    const active = getActiveOrder();
    openConfirm(
      'Zerar quantidades?',
      `Todas as quantidades de "${active.title}" serão zeradas, mantendo nomes e valores.`,
      () => {
        active.items.forEach((it) => { it.qty = ''; });
        saveState();
        renderRows();
        showToast('Quantidades zeradas.');
      }
    );
  });

  document.getElementById('menu-clear-all').addEventListener('click', () => {
    openConfirm(
      'Limpar todos os dados?',
      'Remove todos os pedidos e produtos salvos neste aparelho e volta para 10 espaços em branco.',
      () => {
        state = createDefaultState();
        filter = 'all';
        searchQuery = '';
        document.getElementById('search-input').value = '';
        saveState();
        updateFilterButtons();
        renderRows();
        showToast('Dados limpos.');
      }
    );
  });

  // Init
  updateInstallUI();
  updateFilterButtons();
  renderRows();
})();
