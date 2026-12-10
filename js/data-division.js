/**
 * data-division.js
 * Turns /data/data-division.json into a filterable, searchable catalogue:
 * HD visuals (lightbox), interactive charts (Chart.js, drawn from raw numbers
 * — no image needed), embedded dashboards (Power BI / Tableau / any iframe
 * embed link), and article cards. Everything here is driven entirely by the
 * JSON file — no code changes needed to publish new work.
 */
(function(){
  const ROOT = document.documentElement.dataset.root || '';
  /* Each item has its own real page at /portal/<id>/ (built by
     scripts/build.mjs). Opening a card pushes that URL while the popup is
     showing, so every popup is shareable and indexable. HUB_PATH is where we
     return on close; ASSET_BASE is an absolute copy of ROOT so images and
     links keep working after the address bar changes depth. Both are
     captured once, before anything is pushed. */
  const HUB_PATH = window.location.pathname + window.location.search;
  let ASSET_BASE = ROOT;
  try { ASSET_BASE = new URL(ROOT || './', window.location.href).href; } catch(err) {}
  const PORTAL_ITEM_RE = /\/portal\/([^/]+)\/?$/;
  /* Site typeface for every chart, set once through the chart library's
     global defaults so future charts inherit it too. */
  try {
    if(window.Chart && window.Chart.defaults && window.Chart.defaults.font){
      window.Chart.defaults.font.family = "'Libre Franklin', -apple-system, sans-serif";
    }
  } catch(err) {}
  /* Resolve once Libre Franklin (400/500/600) is usable by canvas text,
     so charts never paint in the fallback serif. Never hangs: 2.5s cap. */
  function ddFontsReady(){
    try {
      if(document.fonts && document.fonts.load){
        return Promise.race([
          Promise.all([
            document.fonts.load('400 12px "Libre Franklin"'),
            document.fonts.load('500 12px "Libre Franklin"'),
            document.fonts.load('600 12px "Libre Franklin"')
          ]),
          new Promise(resolve => setTimeout(resolve, 2500))
        ]);
      }
    } catch(err) {}
    return Promise.resolve();
  }
  // Pagination constants
  const PAGE_SIZE = 15;
  let currentPage = 1;

  // Pagination constants

  let ALL_ITEMS = [];
  let SECTORS = [];
  let activeCategory = 'All';
  let activeQuery = '';
  let activeSector = '';
  let chartInstances = [];

  function esc(s){
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* Card date tag: "2026-09" renders as "Updated: Sep, 2026". */
  const DD_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  function fmtUpdated(ym){
    const m = /^(\d{4})-(\d{2})/.exec(ym || '');
    if(!m) return '';
    const mi = parseInt(m[2], 10);
    if(mi < 1 || mi > 12) return '';
    return `Updated: ${DD_MONTHS[mi - 1]}, ${m[1]}`;
  }

  /* Corner badge, derived from the item's explicit mode field:
     "interactive" for embeds and anything a viewer can explore;
     "static" for images, site-drawn charts and plain datasets. */
  function ddStaticLabel(item){
    const mode = (item && item.mode) ? String(item.mode).toLowerCase() : '';
    if(mode === 'interactive') return 'Interactive';
    if(mode === 'static') return 'Static';
    console.warn(`[dd] item "${item.id || 'unknown'}" has missing or invalid mode "${item.mode}" — badge hidden`);
    return '';
  }

  function cardShell(item, innerHtml, extraClass){
    const sectorTag = item.sector ? `<span class="sector-tag">${esc(item.sector)}</span>` : '';
    const sourceHtml = item.source ? `<div style="display:flex; gap:.625rem; align-items:center; min-width:0; margin-top:auto; padding-bottom:.875rem;">
      <span style="flex:1 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:.72rem; font-weight:400; color:#3d4a5c;" title="${esc(item.source)}">Source: ${esc(item.source)}</span>
    </div>` : '';
    return `
      <article class="dd-card ${extraClass||''}" data-sector="${esc(item.sector||'')}" data-item-id="${esc(item.id)}" role="button" tabindex="0" aria-label="Open details: ${esc(item.title)}">
        <div class="dd-card-media">${innerHtml}</div>
        <div class="card-body" style="display:flex; flex-direction:column; flex:1;">
          <div class="card-meta-top" style="display:flex; justify-content:space-between; align-items:center; width:100%;">
            <span class="dd-updated-tag">${fmtUpdated(item.updated)}</span>
            ${item.sector ? `<span class="sector-tag">${esc(item.sector)}</span>` : ''}
          </div>
          <h4>${item.title}</h4>
          <p class="update-desc" title="${esc(item.description||'')}">${item.description||''}</p>
          ${item.source ? `<div style="display:flex; gap:.625rem; align-items:center; min-width:0; margin-top:auto; padding-bottom:.875rem;">
            <span style="flex:1 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-size:.72rem; font-weight:400; color:#3d4a5c;" title="${esc(item.source)}">Source: ${esc(item.source)}</span>
          </div>` : ''}
        </div>
      </article>`;
  }

  /* Corner badge HTML: omitted entirely when the mode field is missing
     or invalid (ddStaticLabel warns), so no empty badge box is shown. */
  function ddBadgeHtml(item){
    const label = ddStaticLabel(item);
    return label ? `<span class="dd-provider">${label}</span>` : '';
  }

  function renderImageCard(item){
    return cardShell(item, `<img src="${ROOT}${item.image.replace(/^\//,'')}" alt="${esc(item.title)}" loading="lazy" onerror="this.parentElement.innerHTML='<div class=\\'dd-fallback\\'>Visual coming soon</div>'">${ddBadgeHtml(item)}`, 'is-clickable');
  }

  function renderChartCard(item, index){
    const canvasId = `chart-${item.id}-${index}`;
    return cardShell(item, `<canvas id="${canvasId}" width="400" height="300" role="img" aria-label="${esc(ddTypeName(item))}: ${esc(item.title)}"></canvas>${ddBadgeHtml(item)}`, '');
  }

  function renderFallbackCard(item){
    return cardShell(item, `<div class="dd-fallback">Visual coming soon</div>`, '');
  }

  function renderDashboardCard(item){
    return cardShell(item, `
      <div class="dd-dashboard-frame">
        <iframe src="${item.embedUrl}" title="${esc(item.title)}" loading="lazy" tabindex="-1" aria-hidden="true"></iframe>
        ${ddBadgeHtml(item)}
      </div>`, '');
  }

  function renderArticleCard(item){
    return `
      <article class="dd-card" data-sector="${esc(item.sector||'')}" data-item-id="${esc(item.id)}" role="button" tabindex="0" aria-label="Open details: ${esc(item.title)}">
        <div class="dd-card-media"><div class="dd-fallback" style="background:var(--teal); color:#fff;">Read the article →</div>${ddBadgeHtml(item)}</div>
        <div class="card-body">
          <span class="dd-updated-tag">${fmtUpdated(item.updated)}</span>
          <h4>${item.title}</h4>
          <p class="update-desc" title="${esc(item.description||'')}">${item.description||''}</p>
          ${item.sector ? `<span class="sector-tag">${esc(item.sector)}</span>` : ''}
        </div>
      </article>`;
  }

  function draw(){
    const grid = document.getElementById('ddGrid');
    const filtered = ALL_ITEMS.filter(item => {
      const matchCat = activeCategory === 'All' || item.category === activeCategory;
      const matchSector = !activeSector || item.sector === activeSector;
      const matchQuery = !activeQuery || (item.title + item.description + (item.sector||'')).toLowerCase().includes(activeQuery);
      return matchCat && matchSector && matchQuery;
    });

    const total = ALL_ITEMS.length;
    const filteredCount = filtered.length;
    const countEl = document.getElementById('ddCount');
    if (countEl) {
      if (activeCategory !== 'All' || activeSector || activeQuery) {
        countEl.textContent = `Showing ${filtered.length} of ${total} results`;
      } else {
        countEl.textContent = `${filtered.length} result${filtered.length===1?'':'s'}`;
      }
    }

    if(!filtered.length){
      teardownCards();
      grid.innerHTML = `<div class="dd-empty">Nothing matches yet — try a different filter or search term.</div>`;
      renderPager(0);
      return;
    }

    // Clamp current page if beyond last page
    const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
    if(currentPage > totalPages) currentPage = totalPages;
    if(currentPage < 1) currentPage = 1;

    // Get current page items
    const pageItems = paginate(filtered, currentPage, PAGE_SIZE);

    // Teardown old cards before rendering new ones
    teardownCards();

    grid.innerHTML = pageItems.map((item, i) => {
      if(item.type === 'image') return renderImageCard(item);
      if(item.type === 'chart'){
        const v = validateChartItem(item);
        if(!v.ok){
          console.warn(`[dd] skipping chart "${item.id}" (${v.reason}) — showing fallback.`);
          return renderFallbackCard(item);
        }
        return renderChartCard(item, i);
      }
      if(item.type === 'dashboard') return renderDashboardCard(item);
      if(item.type === 'article') return renderArticleCard(item);
      return '';
    }).join('');

    // draw charts after they exist in the DOM
    pageItems.forEach((item, i) => {
      if(item.type !== 'chart') return;
      if(!validateChartItem(item).ok) return;
      const ctx = document.getElementById(`chart-${item.id}-${i}`);
      if(!ctx || !window.Chart) return;
      try {
        const chartConfig = buildChartConfig(item, 'card');
        if(!chartConfig) return;
        const chart = new Chart(ctx, chartConfig);
        chartInstances.push(chart);
      } catch(err) {
        console.warn(`[dd] failed to render chart "${item.id}":`, err);
      }
    });

    // Render pager
    renderPager(filtered.length);

    wireLightbox();
  }

  function renderPager(totalFiltered){
    const grid = document.getElementById('ddGrid');
    let pager = document.getElementById('ddPager');
    const totalPages = Math.ceil(totalFiltered / PAGE_SIZE);
    
    if(totalPages <= 1){
      if(pager) pager.remove();
      return;
    }
    
    if(!pager){
      pager = document.createElement('nav');
      pager.id = 'ddPager';
      pager.setAttribute('aria-label', 'Portal pages');
      grid.parentNode.insertBefore(pager, grid.nextSibling);
    }
    
    pager.innerHTML = `
      <button type="button" class="dd-pager-btn" ${currentPage === 1 ? 'disabled' : ''} aria-disabled="${currentPage === 1}" aria-label="Previous page">← Previous</button>
      <span class="dd-pager-text" aria-live="polite" aria-atomic="true">Page ${currentPage} of ${totalPages}</span>
      <button type="button" class="dd-pager-btn" ${currentPage >= totalPages ? 'disabled' : ''} aria-disabled="${currentPage >= totalPages}" aria-label="Next page">Next →</button>
    `;
    
    const prevBtn = pager.querySelector('button:first-child');
    const nextBtn = pager.querySelector('button:last-child');
    
    prevBtn.addEventListener('click', () => {
      if(currentPage > 1){
        currentPage--;
        draw();
        scrollToFilterBar();
      }
    });
    
    nextBtn.addEventListener('click', () => {
      if(currentPage < totalPages){
        currentPage++;
        draw();
        scrollToFilterBar();
      }
    });
  }

  function scrollToFilterBar(){
    const filterBar = document.querySelector('.dd-filters') || document.getElementById('ddFilters') || document.querySelector('.dd-filters-bar');
    if(filterBar){
      const headerOffset = 80;
      const elementPosition = filterBar.getBoundingClientRect().top;
      const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
      window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
    }
    const countEl = document.getElementById('ddCount');
    if(countEl){
      countEl.setAttribute('tabindex', '-1');
      countEl.focus({ preventScroll: true });
    }
  }

  function renderPager(totalFiltered){
    const grid = document.getElementById('ddGrid');
    let pager = document.getElementById('ddPager');
    const totalPages = Math.ceil(totalFiltered / PAGE_SIZE);
    
    if(totalPages <= 1){
      if(pager) pager.remove();
      return;
    }
    
    if(!pager){
      pager = document.createElement('nav');
      pager.id = 'ddPager';
      pager.setAttribute('aria-label', 'Portal pages');
      grid.parentNode.insertBefore(pager, grid.nextSibling);
    }
    
    const prevDisabled = currentPage === 1;
    const nextDisabled = currentPage >= Math.ceil(totalFiltered / PAGE_SIZE);
    
    pager.innerHTML = `
      <button type="button" class="dd-pager-btn" ${currentPage === 1 ? 'disabled' : ''} aria-disabled="${currentPage === 1}" aria-label="Previous page">← Previous</button>
      <span class="dd-pager-text" aria-live="polite" aria-atomic="true">Page ${currentPage} of ${Math.ceil(totalFiltered / PAGE_SIZE)}</span>
      <button type="button" class="dd-pager-btn" ${currentPage >= Math.ceil(totalFiltered / PAGE_SIZE) ? 'disabled' : ''} aria-disabled="${currentPage >= Math.ceil(totalFiltered / PAGE_SIZE)}" aria-label="Next page">Next →</button>
    `;
    
    const prevBtn = pager.querySelector('button:first-child');
    const nextBtn = pager.querySelector('button:last-child');
    
    prevBtn.addEventListener('click', () => {
      if(currentPage > 1){
        currentPage--;
        draw();
        scrollToFilterBar();
      }
    });
    
    nextBtn.addEventListener('click', () => {
      const totalPages = Math.ceil(totalFiltered / PAGE_SIZE);
      if(currentPage < totalPages){
        currentPage++;
        draw();
        scrollToFilterBar();
      }
    });
  }

  function scrollToFilterBar(){
    const filterBar = document.querySelector('.dd-filters') || document.getElementById('ddFilters') || document.querySelector('.dd-filters-bar');
    if(filterBar){
      const headerOffset = 80; // Account for sticky header
      const elementPosition = filterBar.getBoundingClientRect().top;
      const offsetPosition = elementPosition + window.pageYOffset - headerOffset;
      window.scrollTo({ top: offsetPosition, behavior: 'smooth' });
    }
    // Move focus to results count
    const countEl = document.getElementById('ddCount');
    if(countEl){
      countEl.setAttribute('tabindex', '-1');
      countEl.focus({ preventScroll: true });
    }
  }

  /* One brand palette for every chart: navy, gold, plum, plum-dark.
     Only these four colours may be used for bars, slices and lines.
     Order is fixed: navy, gold, plum, plum-dark. */
  const DD_PALETTE = ['#0d2136','#a8935a','#7e2138','#512137'];

  const DD_TYPE_NAMES = {
    bar: 'Bar chart', horizontalBar: 'Horizontal bar chart', line: 'Line chart',
    area: 'Area chart', pie: 'Pie chart', doughnut: 'Doughnut chart',
    polarArea: 'Polar area chart', groupedBar: 'Grouped bar chart',
    stackedBar: 'Stacked bar chart', stackedBar100: '100% stacked bar chart',
    steppedLine: 'Stepped line chart', radar: 'Radar chart', scatter: 'Scatter chart',
    combo: 'Combination chart', bubble: 'Bubble chart', treemap: 'Treemap'
  };

  const DD_LABEL_TYPES = ['bar','horizontalBar','line','area','pie','doughnut','polarArea',
    'groupedBar','stackedBar','stackedBar100','steppedLine','radar','combo'];
  const DD_KNOWN_TYPES = DD_LABEL_TYPES.concat(['scatter','bubble','treemap']);

  function ddSeriesColor(series, si){
    const c = series && typeof series.color === 'string' ? series.color.trim() : '';
    if(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c)) return c;
    return DD_PALETTE[si % DD_PALETTE.length];
  }

  function ddHexA(hex, alpha){
    const h = hex.replace('#','');
    const full = h.length === 3 ? h.split('').map(ch => ch + ch).join('') : h;
    const n = parseInt(full, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  }

  function formatValue(value, item){
    const unit = item.unit || '';
    const prefix = item.prefix || '';
    if(typeof value === 'number'){
      // At most 2 decimals, trailing zeros dropped
      let v = Number(value.toFixed(2)).toString();
      if(v.includes('.')){
        v = v.replace(/0+$/, '');
        if(v.endsWith('.')) v = v.slice(0, -1);
      }
      // Thousands separators for 1000 and above (en-US)
      if(Math.abs(Number(v)) >= 1000){
        v = Number(v).toLocaleString(undefined, {maximumFractionDigits: 2, minimumFractionDigits: 0});
      }
      // Build result: prefix + value + space + unit (if unit is not '%')
      if(unit === '%'){
        return prefix + v + '%';
      }
      if(unit){
        return prefix + v + ' ' + unit;
      }
      if(prefix){
        return prefix + v;
      }
      return v;
    }
    return String(value);
  }

  function ddFmtVal(v, unit){
    if(v == null || v === '') return '';
    if(typeof v === 'number' && Math.abs(v) >= 1000) v = (v / 1000).toFixed(v % 1000 === 0 ? 0 : 1) + 'k';
    if(!unit) return String(v);
    return unit === '%' ? `${v}%` : `${v} ${unit}`;
  }

  /* Wrap long category labels onto several lines (arrays of lines) so
     nothing is rotated or clipped at the card edge. */
  function ddWrapLabel(label, maxLen){
    const text = String(label == null ? '' : label);
    const max = maxLen || 24;
    if(text.length <= max) return text;
    const words = text.split(/\s+/);
    const lines = [];
    let line = '';
    words.forEach(w => {
      const next = line ? line + ' ' + w : w;
      if(next.length > max && line){ lines.push(line); line = w; }
      else line = next;
    });
    if(line) lines.push(line);
    return lines.length > 1 ? lines : text;
  }

  function ddTypeName(item){
    const t = (item && item.chartType) || 'bar';
    return DD_TYPE_NAMES[t] || DD_TYPE_NAMES.bar;
  }

  /* Pure validation: returns {ok:true} or {ok:false, reason}. Never throws,
     never mutates. One bad item must never stop the rest from rendering. */
  function validateChartItem(item){
    if(!item || item.type !== 'chart') return { ok: false, reason: 'not-a-chart' };
    const type = item.chartType || 'bar';
    if(type === 'treemap') return { ok: false, reason: 'treemap-unsupported' };
    if(type === 'scatter' || type === 'bubble'){
      if(!Array.isArray(item.series) || !item.series.length) return { ok: false, reason: 'empty' };
      for(const s of item.series){
        if(!s || !Array.isArray(s.data) || !s.data.length) return { ok: false, reason: 'empty' };
        for(const p of s.data){
          if(!p || typeof p.x !== 'number' || typeof p.y !== 'number') return { ok: false, reason: 'length' };
          if(type === 'bubble' && typeof p.r !== 'number') return { ok: false, reason: 'length' };
        }
      }
      return { ok: true };
    }
    /* Unknown chartType falls back to "bar" (warned in normalize), so any
       other label-based type validates against labels/series lengths. */
    if(!Array.isArray(item.labels) || !item.labels.length) return { ok: false, reason: 'empty' };
    if(!Array.isArray(item.series) || !item.series.length) return { ok: false, reason: 'empty' };
    for(const s of item.series){
      if(!s || !Array.isArray(s.data) || s.data.length !== item.labels.length){
        return { ok: false, reason: 'length' };
      }
    }
    if(type === 'combo'){
      for(const s of item.series){
        const st = s.type || 'bar';
        if(st !== 'bar' && st !== 'line') return { ok: false, reason: 'combo-type' };
      }
    }
    return { ok: true };
  }

  /* Normalise a valid item into a render-ready copy (never mutates JSON):
     unknown chartType falls back to bar, sortDescending reorders a copy,
     stackedBar100 converts to percentages (raw kept for tooltips/tables),
     bubble radii scale so the largest bubble is ~30px. */
  function normalizeChartItem(item){
    let type = item.chartType || 'bar';
    if(!DD_KNOWN_TYPES.includes(type)){
      console.warn(`[dd] unknown chartType "${type}" for item "${item.id}" — falling back to "bar".`);
      type = 'bar';
    }
    const labels = Array.isArray(item.labels) ? item.labels.slice() : [];
    const series = (item.series || []).map(s => ({
      name: s.name, data: Array.isArray(s.data) ? s.data.slice() : [],
      type: s.type, axis: s.axis, color: s.color, fill: s.fill
    }));
    if((type === 'bar' || type === 'horizontalBar') && item.sortDescending && series.length){
      const order = labels.map((_, i) => i).sort((a, b) => (Number(series[0].data[b]) || 0) - (Number(series[0].data[a]) || 0));
      const sortedLabels = order.map(i => labels[i]);
      series.forEach(s => { s.data = order.map(i => s.data[i]); });
      return { type, labels: sortedLabels, series };
    }
    if(type === 'stackedBar100'){
      const totals = labels.map((_, li) => series.reduce((t, s) => t + (Number(s.data[li]) || 0), 0));
      series.forEach(s => {
        s._raw = s.data.slice();
        s.data = s.data.map((v, li) => totals[li] > 0 ? +((Number(v) || 0) / totals[li] * 100).toFixed(1) : 0);
      });
    }
    if(type === 'bubble'){
      let maxR = 0;
      series.forEach(s => s.data.forEach(p => { if(p && typeof p.r === 'number' && p.r > maxR) maxR = p.r; }));
      const k = maxR > 0 ? 30 / maxR : 1;
      series.forEach(s => { s.data = s.data.map(p => ({ x: p.x, y: p.y, r: Math.max(2, p.r * k) })); });
    }
    return { type, labels, series };
  }

  /* Pagination helpers */
  function paginate(list, page, size){
    const start = (page - 1) * size;
    return list.slice(start, start + size);
  }

  function pageOfItem(list, id, size){
    const index = list.findIndex(item => item.id === id);
    if(index === -1) return 1;
    return Math.floor(index / size) + 1;
  }

  /* Teardown function to clean up old cards before rendering new page/filter */
  function teardownCards(){
    // Destroy all chart instances
    chartInstances.forEach(chart => { try { chart.destroy(); } catch(err) {} });
    chartInstances = [];

    // Remove iframes and images, clear event listeners
    const grid = document.getElementById('ddGrid');
    if(grid){
      // Clear iframes
      grid.querySelectorAll('iframe').forEach(iframe => {
        try { iframe.src = 'about:blank'; } catch(err) {}
      });
      // Clear images
      grid.querySelectorAll('img').forEach(img => {
        try { img.src = ''; } catch(err) {}
      });
      // Remove all child nodes (this removes event listeners too)
      grid.innerHTML = '';
    }
  }

  /* Pagination helpers */
  function paginate(list, page, size){
    const start = (page - 1) * size;
    return list.slice(start, start + size);
  }

  function pageOfItem(list, id, size){
    const index = list.findIndex(item => item.id === id);
    if(index === -1) return 1;
    return Math.floor(index / size) + 1;
  }

  /* Teardown function to clean up old cards before rendering new page/filter */
  function teardownCards(){
    // Destroy all chart instances
    chartInstances.forEach(chart => { try { chart.destroy(); } catch(err) {} });
    chartInstances = [];

    // Remove iframes and images, clear event listeners
    const grid = document.getElementById('ddGrid');
    if(grid){
      // Clear iframes
      grid.querySelectorAll('iframe').forEach(iframe => {
        try { iframe.src = 'about:blank'; } catch(err) {}
      });
      // Clear images
      grid.querySelectorAll('img').forEach(img => {
        try { img.src = ''; } catch(err) {}
      });
      // Remove all child nodes (this removes event listeners too)
      grid.innerHTML = '';
    }
  }

  function buildChartConfig(item, context) {
    const validity = validateChartItem(item);
    if(!validity.ok){
      if(validity.reason === 'unknown-type'){
        /* fall through to bar fallback below */
      } else {
        return null;
      }
    }
    const norm = normalizeChartItem(item);
    const type = norm.type;
    const labels = norm.labels;
    const series = norm.series;
    if(type === 'treemap'){
      console.warn(`[dd] chartType "treemap" for item "${item.id}" is not supported — showing fallback.`);
      return null;
    }
    const isModal = context === 'modal';
    const tickSize = isModal ? 14 : 12;
    const legendSize = isModal ? 14 : 12;
    const unit = item.unit || '';
    const showTitles = isModal;

    const tooltipLabel = function(ctx){
      const ds = ctx.dataset;
      const si = ctx.datasetIndex;
      const sName = ds.label ? ds.label + ': ' : '';
      // Determine the value key based on indexAxis
      const vKey = ctx.chart.options.indexAxis === 'y' ? 'x' : 'y';
      const val = ctx.parsed[vKey] !== undefined ? ctx.parsed[vKey] : ctx.parsed;
      if(type === 'stackedBar100'){
        const raw = ds._raw ? ds._raw[ctx.dataIndex] : val;
        const pct = typeof val === 'number' ? val : ctx.parsed;
        return `${sName}${raw} (${pct}%)`;
      }
      if(type === 'scatter'){
        const p = ctx.raw || {};
        return `${sName}(${p.x}, ${p.y})`;
      }
      if(type === 'bubble'){
        const p = ctx.raw || {};
        return `${sName}(${p.x}, ${p.y}, size ${p.r == null ? '' : Math.round(p.r)})`;
      }
      if(type === 'pie' || type === 'doughnut' || type === 'polarArea'){
        const v = ctx.parsed;
        return `${ctx.label}: ${formatValue(typeof v === 'number' ? v : v, item)}`;
      }
      return `${sName}${formatValue(val, item)}`;
    };

    const baseConfig = {
      type: type === 'horizontalBar' ? 'bar'
        : type === 'area' ? 'line'
        : type === 'steppedLine' ? 'line'
        : type === 'groupedBar' ? 'bar'
        : type === 'stackedBar' ? 'bar'
        : type === 'stackedBar100' ? 'bar'
        : type === 'combo' ? 'bar'
        : type,
      data: { labels: labels, datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        /* Let card clicks bubble: Chart.js handles hover via mousemove only,
           never click, so the grid's delegated click listener always fires. */
        events: ['mousemove', 'mouseout', 'touchstart', 'touchmove'],
        plugins: {
          legend: {
            display: series.length > 1 || ['pie','doughnut','polarArea','treemap'].includes(type),
            position: 'bottom',
            labels: { boxWidth: 10, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' }, padding: 16, usePointStyle: (type === 'pie' || type === 'doughnut'), color: '#000000' }
          },
          tooltip: {
            backgroundColor: 'rgba(13,33,54,0.9)',
            titleFont: { family: "'Libre Franklin', -apple-system, sans-serif", size: isModal ? 14 : 12, weight: '500' },
            bodyFont: { family: "'Libre Franklin', -apple-system, sans-serif", size: isModal ? 14 : 12, weight: '400' },
            padding: 10,
            cornerRadius: 4,
            mode: 'index',
            axis: type === 'horizontalBar' ? 'y' : 'x',
            intersect: false,
            callbacks: { label: tooltipLabel }
          }
        },
        scales: {},
        layout: {
          padding: { left: 0, right: 0, top: 8, bottom: 0 }
        },
        animation: (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
          ? false
          : { duration: 750, easing: 'easeOutQuart' }
      }
    };

    /* Bar family */
    if(['bar','horizontalBar','groupedBar','stackedBar','stackedBar100'].includes(type)){
      if(type === 'horizontalBar') baseConfig.options.indexAxis = 'y';
      const stacked = type === 'stackedBar' || type === 'stackedBar100';
      baseConfig.data.datasets = series.map((s, si) => ({
        label: s.name,
        data: s.data,
        backgroundColor: ddSeriesColor(s, si),
        borderWidth: 0
      }));
      const catAxis = type === 'horizontalBar' ? 'y' : 'x';
      const valAxis = type === 'horizontalBar' ? 'x' : 'y';
      const tickUnit = type === 'stackedBar100' ? '%' : unit;
      baseConfig.options.scales[catAxis] = {
        stacked: stacked || undefined,
        border: { display: false },
        grid: { display: false, drawBorder: false, drawOnChartArea: false },
        ...(type === 'horizontalBar' ? {} : { type: 'category' }),
        ticks: {
          font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000',
          maxRotation: 0, autoSkip: true, padding: 8,
          callback: function(value){ const l = this.getLabelForValue(value); return ddWrapLabel(l, 24); }
        }
      };
      baseConfig.options.scales[valAxis] = {
        stacked: stacked || undefined,
        border: { display: false },
        grid: { color: '#eee', drawBorder: false, drawOnChartArea: true, drawTicks: false },
        ticks: {
          font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8,
          callback: function(value){ return formatValue(value, item); }
        },
        beginAtZero: true
      };
      if(showTitles){
        if(item.xAxisTitle) baseConfig.options.scales.x.title = { display: true, text: item.xAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
        if(item.yAxisTitle) baseConfig.options.scales.y.title = { display: true, text: item.yAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
      }
      baseConfig.options.interaction = { intersect: false, mode: 'index', axis: type === 'horizontalBar' ? 'y' : 'x' };
    }

    /* Line family */
    if(['line','area','steppedLine'].includes(type)){
      baseConfig.data.datasets = series.map((s, si) => {
        const c = ddSeriesColor(s, si);
        return {
          label: s.name,
          data: s.data,
          borderColor: c,
          backgroundColor: type === 'area' ? ddHexA(c, 0.22) : c,
          borderWidth: 2,
          fill: type === 'area' ? true : false,
          stepped: type === 'steppedLine' ? true : false,
          tension: type === 'steppedLine' ? 0 : 0.3,
          pointRadius: isModal ? 3 : 2,
          pointBackgroundColor: c
        };
      });
      baseConfig.options.scales = cartesianValueScales(tickSize, unit);
      if(showTitles){
        if(item.xAxisTitle) baseConfig.options.scales.x.title = { display: true, text: item.xAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
        if(item.yAxisTitle) baseConfig.options.scales.y.title = { display: true, text: item.yAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
      }
      baseConfig.options.interaction = { intersect: false, mode: 'index', axis: type === 'horizontalBar' ? 'y' : 'x' };
    }

/* Circular */
if(['pie','doughnut','polarArea'].includes(type)){
  baseConfig.data.datasets = series.map(s => ({
    label: s.name,
    data: s.data,
    backgroundColor: labels.map((_, li) => DD_PALETTE[li % DD_PALETTE.length]),
    borderWidth: 0
  }));
  baseConfig.options.scales = {};
  if(type === 'doughnut') baseConfig.options.cutout = '65%';
  if(type === 'polarArea'){
    baseConfig.options.scales = {
      r: {
        border: { display: false },
        grid: { color: '#eee' },
        angleLines: { color: '#eee' },
        ticks: { display: false, beginAtZero: true },
        pointLabels: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000' }
      }
    };
  }
  baseConfig.options.plugins.legend.labels = {
    ...baseConfig.options.plugins.legend.labels,
    font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' },
    color: '#000000'
  };
}

/* Radar */
if(type === 'radar'){
  baseConfig.data.datasets = series.map((s, si) => {
    const c = ddSeriesColor(s, si);
    return {
      label: s.name,
      data: s.data,
      borderColor: c,
      backgroundColor: ddHexA(c, 0.2),
      borderWidth: 2,
      pointRadius: isModal ? 3 : 2,
      pointBackgroundColor: c
    };
  });
  baseConfig.options.scales = {
    r: {
      border: { display: false },
      grid: { color: '#eee' },
      angleLines: { color: '#eee' },
      ticks: { display: false, beginAtZero: true },
      pointLabels: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000' }
    }
  };
  baseConfig.options.plugins.legend.labels = {
    ...baseConfig.options.plugins.legend.labels,
    font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' },
    color: '#000000'
  };
}

/* Scatter */
if(type === 'scatter'){
  baseConfig.data.datasets = series.map((s, si) => {
    const c = ddSeriesColor(s, si);
    return {
      label: s.name,
      data: s.data,
      backgroundColor: c,
      borderColor: c,
      pointRadius: isModal ? 4 : 3
    };
  });
  baseConfig.options.scales = pointScales(tickSize, unit, showTitles, item);
  baseConfig.options.plugins.legend.labels = {
    ...baseConfig.options.plugins.legend.labels,
    font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' },
    color: '#000000'
  };
}

/* Bubble */
if(type === 'bubble'){
  baseConfig.data.datasets = series.map((s, si) => {
    const c = ddSeriesColor(s, si);
    return {
      label: s.name,
      data: s.data,
      backgroundColor: ddHexA(c, 0.55),
      borderColor: c,
      borderWidth: 1
    };
  });
  baseConfig.options.scales = pointScales(tickSize, unit, showTitles, item);
  baseConfig.options.plugins.legend.labels = {
    ...baseConfig.options.plugins.legend.labels,
    font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' },
    color: '#000000'
  };
}

/* Combo */
if(type === 'combo'){
  const useRight = series.some(s => s.axis === 'right');
  baseConfig.data.datasets = series.map((s, si) => {
    const c = ddSeriesColor(s, si);
    const st = s.type === 'line' ? 'line' : 'bar';
    const d = {
      type: st,
      label: s.name,
      data: s.data,
      yAxisID: s.axis === 'right' ? 'y1' : 'y',
      borderColor: c,
      backgroundColor: st === 'bar' ? c : 'transparent',
      borderWidth: st === 'line' ? 2 : 0,
      fill: false,
      tension: 0.3,
      pointRadius: 2,
      pointBackgroundColor: c
    };
    return d;
  });
  baseConfig.options.scales.x = {
    border: { display: false },
    grid: { display: false, drawBorder: false, drawOnChartArea: false },
    ticks: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', maxRotation: 0, autoSkip: true, padding: 8 }
  };
  baseConfig.options.scales.y = {
    border: { display: false },
    grid: { color: '#eee', drawBorder: false, drawOnChartArea: true, drawTicks: false },
    ticks: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8 },
    beginAtZero: true
  };
  if(showTitles){
    if(item.xAxisTitle) baseConfig.options.scales.x.title = { display: true, text: item.xAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
    if(item.yAxisTitle) baseConfig.options.scales.y.title = { display: true, text: item.yAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
  }
  if(useRight){
    baseConfig.options.scales.y1 = {
      position: 'right',
      border: { display: false },
      grid: { drawOnChartArea: false, drawBorder: false },
      ticks: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8 },
      beginAtZero: true
    };
    if(showTitles && item.rightAxisTitle){
      baseConfig.options.scales.y1.title = { display: true, text: item.rightAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
    }
  }
  baseConfig.options.interaction = { intersect: false, mode: 'index' };
  baseConfig.options.plugins.legend.labels = {
    ...baseConfig.options.plugins.legend.labels,
    font: { family: "'Libre Franklin', -apple-system, sans-serif", size: legendSize, weight: '500' },
    color: '#000000'
};
}
return baseConfig;
}

function cartesianValueScales(tickSize, unit){
    return {
      x: {
        border: { display: false },
        grid: { display: false, drawBorder: false, drawOnChartArea: false },
        ticks: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', maxRotation: 0, autoSkip: true, padding: 8 }
      },
      y: {
        border: { display: false },
        grid: { color: '#eee', drawBorder: false, drawOnChartArea: true, drawTicks: false },
        ticks: {
          font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8,
          callback: function(value){ return formatValue(value, item); }
        },
        beginAtZero: true
      }
    };
  }

  function pointScales(tickSize, unit, showTitles, item){
    const scales = {
      x: {
        type: 'linear',
        border: { display: false },
        grid: { display: false, drawBorder: false, drawOnChartArea: false },
        ticks: { font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8 }
      },
      y: {
        type: 'linear',
        border: { display: false },
        grid: { color: '#eee', drawBorder: false, drawOnChartArea: true, drawTicks: false },
        ticks: {
          font: { family: "'Libre Franklin', -apple-system, sans-serif", size: tickSize, weight: '500' }, color: '#000000', padding: 8,
          callback: function(value){ return formatValue(value, item); }
        },
        beginAtZero: false
      }
    };
    if(showTitles){
      if(item.xAxisTitle) scales.x.title = { display: true, text: item.xAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
      if(item.yAxisTitle) scales.y.title = { display: true, text: item.yAxisTitle, font: { family: "'Libre Franklin', -apple-system, sans-serif", size: 14, weight: '500' }, color: '#000000' };
    }
    return scales;
  }

  function wireLightbox(){
    document.querySelectorAll('[data-lightbox]').forEach(img => {
      img.addEventListener('click', () => {
        const modal = document.getElementById('ddLightbox');
        modal.querySelector('img').src = img.dataset.lightbox;
        modal.querySelector('figcaption').textContent = img.dataset.caption;
        modal.classList.add('open');
      });
    });
  }

  function wireLightboxClose(){
    const modal = document.getElementById('ddLightbox');
    if(!modal) return;
    modal.querySelector('.dd-lightbox-close').addEventListener('click', () => modal.classList.remove('open'));
    modal.addEventListener('click', (e) => { if(e.target === modal) modal.classList.remove('open'); });
    document.addEventListener('keydown', (e) => { if(e.key === 'Escape') modal.classList.remove('open'); });
  }

  /* ------------------------------------------------------------------ */
  /* Detail modal: opens any portal card in a 90%-viewport window        */
  /* ------------------------------------------------------------------ */
  let modalEl = null;
  let modalChart = null;
  let modalOpenId = null;
  let modalOpener = null;
  let modalFocusTimer = null;
  let suppressHashChange = false;
  let prevBodyOverflow = '';
  let prevBodyPaddingRight = '';

  function isPlaceholderUrl(url){
    return !url || /REPLACE_WITH/i.test(url);
  }

  function isRealUrl(url){
    return !!url && /^https?:\/\//i.test(url);
  }

  function isExternalUrl(url){
    return /^https?:\/\//i.test(url || '');
  }

  function modalArticleHref(item){
    if(!item.link || item.link === '#') return null;
    const href = item.link;
    if(isExternalUrl(href)) return { href, external: true };
    return { href: ASSET_BASE + href.replace(/^\//, ''), external: false };
  }

  function ensureModal(){
    if(modalEl) return modalEl;
    modalEl = document.createElement('div');
    modalEl.className = 'dd-modal';
    modalEl.id = 'ddDetailModal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-labelledby', 'ddDetailTitle');
    modalEl.setAttribute('aria-hidden', 'true');
    modalEl.innerHTML = `
      <div class="dd-modal__backdrop" data-dd-close></div>
      <div class="dd-modal__window" role="document">
        <button type="button" class="dd-modal__close" data-dd-close aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
        <div class="dd-modal__visual" id="ddDetailVisual"></div>
        <div class="dd-modal__details" id="ddDetailDetails"></div>
      </div>`;
    document.body.appendChild(modalEl);
    modalEl.querySelector('.dd-modal__backdrop').addEventListener('click', () => closeDetail());
    modalEl.querySelector('.dd-modal__close').addEventListener('click', () => closeDetail());
    modalEl.addEventListener('keydown', trapModalTab);
    return modalEl;
  }

  function modalVisualHtml(item){
    const visualClass = item.type === 'chart' ? ' dd-modal__visual--chart'
      : item.type === 'article' ? ' dd-modal__visual--article' : '';
    let inner = '';
    if(item.type === 'chart'){
      const hasData = validateChartItem(item).ok;
      inner = hasData
        ? `<div class="dd-modal__chart-wrap"><canvas id="ddDetailChart" role="img" aria-label="${esc(ddTypeName(item))}: ${esc(item.title)}"></canvas></div>`
        : `<div class="dd-fallback">Visual coming soon</div>`;
    } else if(item.type === 'image'){
      inner = item.image
        ? `<img src="${ASSET_BASE}${String(item.image).replace(/^\//, '')}" alt="${esc(item.title)}" loading="lazy">`
        : `<div class="dd-fallback">Visual coming soon</div>`;
    } else if(item.type === 'dashboard'){
      if(isPlaceholderUrl(item.embedUrl)){
        inner = `<div class="dd-fallback">Dashboard coming soon</div>`;
      } else {
        inner = `
          
          <iframe src="${esc(item.embedUrl)}" title="${esc(item.title)} — embedded dashboard" loading="lazy" style="width:100%; height:100%; border:0;"></iframe>
          <div class="dd-modal__embed-fallback" data-dd-embed-fallback hidden>
            <p>This dashboard could not be displayed here.</p>
            <a href="${esc(item.embedUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-gold">Open in new tab</a>
          </div>`;
      }
    } else if(item.type === 'article'){
      inner = `<h3>${item.title}</h3>`;
    } else {
      inner = `<div class="dd-fallback">Visual coming soon</div>`;
    }
    return { cls: visualClass, inner };
  }

  function modalTableCell(v, item){
    if(v == null || v === '') return `<td style="text-align:right;">&ndash;</td>`;
    if(typeof v === 'number') return `<td style="text-align:right;">${esc(formatValue(v, item))}</td>`;
    if(typeof v === 'object') return `<td style="text-align:right;">${esc(`(${v.x}, ${v.y}${v.r == null ? '' : ', ' + v.r})`)}</td>`;
    return `<td style="text-align:right;">${esc(v)}</td>`;
  }

  function modalTableHtml(item){
    if(item.type !== 'chart') return '';
    if(!validateChartItem(item).ok) return '';
    const type = item.chartType || 'bar';
    const unit = item.unit || '';
    const unitNote = unit ? ` <span style="font-weight:400;">(${esc(unit)})</span>` : '';
    const wrap = inner => `<div class="dd-modal__table-wrap"><table class="dd-modal__details-table"><caption class="sr-only" style="position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0);">Data for ${esc(item.title)}</caption>${inner}</table></div>`;

    if(type === 'scatter'){
      const rows = item.series.map(s => (s.data || []).map(p =>
        `<tr><th scope="row" style="font-weight:400; text-transform:none; letter-spacing:0;">${esc(s.name)}</th><td style="text-align:right;">${esc(p.x)}</td><td style="text-align:right;">${esc(p.y)}</td></tr>`
      ).join('')).join('');
      return wrap(`<thead><tr><th scope="col">Series</th><th scope="col" style="text-align:right;">X${unitNote}</th><th scope="col" style="text-align:right;">Y${unitNote}</th></tr></thead><tbody>${rows}</tbody>`);
    }
    if(type === 'bubble'){
      const rows = item.series.map(s => (s.data || []).map(p =>
        `<tr><th scope="row" style="font-weight:400; text-transform:none; letter-spacing:0;">${esc(s.name)}</th><td style="text-align:right;">${esc(p.x)}</td><td style="text-align:right;">${esc(p.y)}</td><td style="text-align:right;">${esc(p.r)}</td></tr>`
      ).join('')).join('');
      return wrap(`<thead><tr><th scope="col">Series</th><th scope="col" style="text-align:right;">X${unitNote}</th><th scope="col" style="text-align:right;">Y${unitNote}</th><th scope="col" style="text-align:right;">Size${unitNote}</th></tr></thead><tbody>${rows}</tbody>`);
    }
    // Build table header based on unit/prefix
    const prefix = item.prefix || '';
    let valueHeader = 'VALUE';
    if(unit === '%'){
      valueHeader = 'VALUE (%)';
    } else if(prefix){
      valueHeader = `VALUE (${prefix.trim()})`;
    }

    if(type === 'pie' || type === 'doughnut' || type === 'polarArea'){
      const s = item.series[0] || { data: [] };
      const rows = (item.labels || []).map((label, li) =>
        `<tr><th scope="row" style="font-weight:400; text-transform:none; letter-spacing:0;">${esc(label)}</th>${modalTableCell(s.data[li], item)}</tr>`
      ).join('');
      return wrap(`<thead><tr><th scope="col">Label</th><th scope="col" style="text-align:right;">${valueHeader}</th></tr></thead><tbody>${rows}</tbody>`);
    }
    const multi = item.series.length > 1;
    const head = multi
      ? `<tr><th scope="col">Label</th>${item.series.map(s => `<th scope="col" style="text-align:right;">${esc(s.name)}</th>`).join('')}</tr>`
      : `<tr><th scope="col">Label</th><th scope="col" style="text-align:right;">${valueHeader}</th></tr>`;
    const rows = (item.labels || []).map((label, li) => {
      const cells = item.series.map(s => modalTableCell(Array.isArray(s.data) ? s.data[li] : '', item)).join('');
      const shown = typeof label === 'string' ? label : (Array.isArray(label) ? label.join(' ') : String(label));
      return `<tr><th scope="row" style="font-weight:400; text-transform:none; letter-spacing:0;">${esc(shown)}</th>${cells}</tr>`;
    }).join('');
    const note = type === 'stackedBar100'
      ? `<p style="font-size:.85rem; color:var(--ink-soft); margin:.75rem 0 0;">Values below are the raw numbers; the chart displays each category as percentages.</p>`
      : '';
    return wrap(`<thead>${head}</thead><tbody>${rows}</tbody>`) + note;
  }

  function modalDetailsHtml(item){
    const link = modalArticleHref(item);
    const realDashboard = item.type === 'dashboard' && isRealUrl(item.embedUrl) && !isPlaceholderUrl(item.embedUrl);
    return `
      <span class="dd-modal__details-tag">${item.category || ''}</span>
      <hr class="dd-modal__details-rule">
      <h2 class="dd-modal__details-title" id="ddDetailTitle">${item.title}</h2>
      ${item.sector ? `<div class="dd-modal__details-row"><div><p class="dd-modal__details-label">Sector</p><p class="dd-modal__details-value">${esc(item.sector)}</p></div></div>` : ''}
      ${item.description ? `<p class="dd-modal__details-desc">${item.description}</p>` : ''}
      ${modalTableHtml(item)}
      ${item.source ? `<div class="dd-modal__details-row" style="display:flex; gap:2rem; flex-wrap:wrap; align-items:flex-start;">
      <div style="flex:1; min-width:0;">
        <p class="dd-modal__details-label">Source</p>
        <p class="dd-modal__details-value" style="font-size:.875rem; line-height:1.5;">${item.sourceUrl ? `<a href="${esc(item.sourceUrl)}" target="_blank" rel="noopener noreferrer" style="color:#0d2136; text-decoration:underline;">${esc(item.source)}</a>` : esc(item.source)}</p>
      </div>
    </div>` : ''}
      ${item.type === 'dashboard' && item.provider ? `<div class="dd-modal__details-row"><div><p class="dd-modal__details-label">Provider</p><p class="dd-modal__details-value">${esc(item.provider)}</p></div></div>` : ''}
      ${realDashboard ? `<p style="margin:0;"><a href="${esc(item.embedUrl)}" target="_blank" rel="noopener noreferrer" style="background:#0d2136; color:#fff; font-weight:700; font-family:'Libre Franklin',sans-serif; font-size:.875rem; padding:.75rem 1.375rem; display:inline-block; text-decoration:none; white-space:nowrap; position:relative;">Open in new tab <span style="position:absolute; top:50%; right:.875rem; transform:translateY(-50%);">&#8599;</span></a></p>` : ''}
      ${item.type === 'article' && link ? `<p style="margin:1.5rem 0 0;"><a class="dd-modal__details-btn" href="${esc(link.href)}"${link.external ? ' target="_blank" rel="noopener noreferrer"' : ''}>Read the full article &rarr;</a></p>` : ''}`;
  }

  function trapModalTab(e){
    if(e.key !== 'Tab' || !modalOpenId) return;
    const win = modalEl.querySelector('.dd-modal__window');
    const focusable = Array.from(
      win.querySelectorAll('a[href], button:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])')
    ).filter(el => el.getClientRects().length > 0);
    if(!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if(e.shiftKey && document.activeElement === first){
      e.preventDefault(); last.focus();
    } else if(!e.shiftKey && document.activeElement === last){
      e.preventDefault(); first.focus();
    }
  }

  function lockBodyScroll(){
    prevBodyOverflow = document.body.style.overflow;
    prevBodyPaddingRight = document.body.style.paddingRight;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if(scrollbar > 0) document.body.style.paddingRight = scrollbar + 'px';
  }

  function unlockBodyScroll(){
    document.body.style.overflow = prevBodyOverflow;
    document.body.style.paddingRight = prevBodyPaddingRight;
  }

  function portalURL(id){
    return id ? ASSET_BASE + 'portal/' + encodeURIComponent(id) + '/' : HUB_PATH;
  }

  /* Id of the item whose real URL is in the address bar, or ''. */
  function modalIdFromPath(){
    const m = PORTAL_ITEM_RE.exec(window.location.pathname || '');
    if(!m) return '';
    let id = m[1];
    try { id = decodeURIComponent(id); } catch(err) {}
    return findItem(id) ? id : '';
  }

  /* Keeps the name setHash so the call sites read the same; it now writes
     the item's real page URL (/portal/<id>/) instead of a #item- fragment. */
  function setHash(id, mode){
    const url = portalURL(id);
    suppressHashChange = true;
    try {
      if(mode === 'push') history.pushState({ ddItem: id || null }, '', url);
      else history.replaceState({ ddItem: id || null }, '', url);
    } catch(err) { /* file:// or restricted context: ignore */ }
    setTimeout(() => { suppressHashChange = false; }, 0);
  }

  function findItem(id){
    return ALL_ITEMS.find(it => it.id === id) || null;
  }

  function openDetail(id, opts){
    opts = opts || {};
    const item = findItem(id);
    if(!item) return false;
    const root = ensureModal();
    const visual = root.querySelector('#ddDetailVisual');
    const details = root.querySelector('#ddDetailDetails');
    if(!modalOpenId){
      modalOpener = document.activeElement && document.activeElement.closest
        ? document.activeElement.closest('[data-item-id]') || document.activeElement
        : document.activeElement;
      lockBodyScroll();
    } else if(modalChart){
      modalChart.destroy();
      modalChart = null;
    }
    modalOpenId = id;
    const v = modalVisualHtml(item);
    visual.className = 'dd-modal__visual' + v.cls;
    visual.innerHTML = v.inner;
    details.scrollTop = 0;
    details.innerHTML = modalDetailsHtml(item);

    const frame = visual.querySelector('iframe');
    if(frame){
      const loading = visual.querySelector('[data-dd-loading]');
      const fallback = visual.querySelector('[data-dd-embed-fallback]');
      frame.addEventListener('load', () => { if(loading) loading.hidden = true; }, { once: true });
      frame.addEventListener('error', () => {
        if(loading) loading.hidden = true;
        if(fallback) fallback.hidden = false;
      }, { once: true });
    }
    const img = visual.querySelector('img');
    if(img){
      img.addEventListener('error', () => {
        const wrap = visual;
        wrap.classList.remove('dd-modal__visual--chart', 'dd-modal__visual--article');
        wrap.innerHTML = `<div class="dd-fallback">Visual coming soon</div>`;
      }, { once: true });
    }

    const wasAlreadyOpen = root.classList.contains('open');
    root.classList.add('open');
    root.setAttribute('aria-hidden', 'false');
    if(opts.pushHash === false){
      /* hash already present (deep link): do not push */
    } else if(wasAlreadyOpen){
      setHash(id, 'replace');
    } else {
      setHash(id, 'push');
    }

    const closeBtn = root.querySelector('.dd-modal__close');
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if(closeBtn){
      /* The window fades in over ~200ms; focusing while it is still
         visibility:hidden would fail, so wait for the transition. */
      if(reducedMotion){
        try { closeBtn.focus({ preventScroll: true }); } catch(err) {}
      } else {
        if(modalFocusTimer) clearTimeout(modalFocusTimer);
        modalFocusTimer = setTimeout(() => {
          modalFocusTimer = null;
          if(modalOpenId === id){
            try { closeBtn.focus({ preventScroll: true }); } catch(err) {}
          }
        }, 230);
      }
    }

    if(item.type === 'chart' && validateChartItem(item).ok){
      ddFontsReady().then(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if(modalOpenId !== id) return;
          const canvas = document.getElementById('ddDetailChart');
          if(!canvas || !window.Chart) return;
          try {
            const cfg = buildChartConfig(item, 'modal');
            if(!cfg) return;
            modalChart = new Chart(canvas, cfg);
          } catch(err) {
            console.warn(`[dd] failed to render modal chart "${item.id}":`, err);
          }
        }));
      });
    }
    return true;
  }

  function closeDetail(opts){
    opts = opts || {};
    if(!modalOpenId) return;
    modalOpenId = null;
    if(modalFocusTimer){ clearTimeout(modalFocusTimer); modalFocusTimer = null; }
    if(modalChart){ try { modalChart.destroy(); } catch(err) {} modalChart = null; }
    const root = ensureModal();
    const frame = root.querySelector('#ddDetailVisual iframe');
    if(frame){ try { frame.src = 'about:blank'; } catch(err) {} }
    root.classList.remove('open');
    root.setAttribute('aria-hidden', 'true');
    /* Clear stale content after the fade-out so no chart canvas,
       iframe or listeners linger; guarded so a quick reopen wins. */
    const clearStale = () => {
      if(modalOpenId) return;
      const v = root.querySelector('#ddDetailVisual');
      const d = root.querySelector('#ddDetailDetails');
      if(v) v.innerHTML = '';
      if(d) d.innerHTML = '';
    };
    if(typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      clearStale();
    } else {
      setTimeout(clearStale, 240);
    }
    unlockBodyScroll();
    if(!opts.fromPop && modalIdFromPath()){
      setHash(null, 'replace');
    }
    if(modalOpener && document.contains(modalOpener)){
      try { modalOpener.focus({ preventScroll: true }); } catch(err) { try { modalOpener.focus(); } catch(e2) {} }
    }
    modalOpener = null;
  }

  function wireDetailModal(){
    const grid = document.getElementById('ddGrid');
    if(grid && !grid.dataset.ddModalWired){
      grid.dataset.ddModalWired = '1';
      grid.addEventListener('click', (e) => {
        if(e.target.closest('a[href]')) return;
        if(e.target.closest('button')) return;
        const card = e.target.closest('[data-item-id]');
        if(card) openDetail(card.getAttribute('data-item-id'));
      });
      grid.addEventListener('keydown', (e) => {
        if(e.key !== 'Enter' && e.key !== ' ') return;
        const card = e.target.closest ? e.target.closest('[data-item-id]') : null;
        if(!card) return;
        if(card.tagName === 'A' || card.tagName === 'BUTTON') return;
        e.preventDefault();
        openDetail(card.getAttribute('data-item-id'));
      });
    }
    if(!document.body.dataset.ddModalKeys){
      document.body.dataset.ddModalKeys = '1';
      document.addEventListener('keydown', (e) => {
        if(e.key === 'Escape' && modalOpenId) closeDetail();
      });
      window.addEventListener('popstate', () => {
        if(suppressHashChange) return;
        const id = modalIdFromPath();
        if(id){
          if(modalOpenId !== id) openDetail(id, { pushHash: false });
        } else if(modalOpenId){
          closeDetail({ fromPop: true });
        }
      });
    }
  }

  function openFromHash(){
    /* Old links used #item-<id>; the popup now lives at /portal/<id>/.
       Open it and quietly swap the address to the new form. */
    const m = (window.location.hash || '').match(/^#item-(.+)$/);
    if(!m) return false;
    let id = m[1];
    try { id = decodeURIComponent(id); } catch(err) {}
    if(!findItem(id)) return false;
    const portalTab = document.querySelector('.dd-tab-btn[data-view="portal"]');
    if(portalTab && portalTab.getAttribute('aria-selected') !== 'true'){
      portalTab.click();
    }
    // Ensure the item's page is shown before opening the detail
    const filtered = ALL_ITEMS.filter(item => {
      const matchCat = activeCategory === 'All' || item.category === activeCategory;
      const matchSector = !activeSector || item.sector === activeSector;
      const matchQuery = !activeQuery || (item.title + item.description + (item.sector||'')).toLowerCase().includes(activeQuery);
      return matchCat && matchSector && matchQuery;
    });
    const page = pageOfItem(filtered, id, PAGE_SIZE);
    if(page !== currentPage){
      currentPage = page;
      draw();
    }
    openDetail(id, { pushHash: false });
    setHash(id, 'replace');
    return true;
  }

  function wireFilters(categories){
    const tabWrap = document.getElementById('ddTabs');
    const cats = ['All', ...categories];
    tabWrap.innerHTML = cats.map(c => `<button type="button" class="dd-tab${c==='All'?' active':''}" data-cat="${c}">${c}</button>`).join('');
    tabWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.dd-tab');
      if(!btn) return;
      tabWrap.querySelectorAll('.dd-tab').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.cat;
      currentPage = 1; // Reset to page 1 on filter change
      updateClearButtonVisibility();
      draw();
    });

    const search = document.getElementById('ddSearch');
    search.addEventListener('input', () => { 
      activeQuery = search.value.trim().toLowerCase(); 
      updateClearButtonVisibility();
      draw(); 
    });

    // Sector dropdown
    const sectorTrigger = document.getElementById('ddSectorTrigger');
    const sectorPanel = document.getElementById('ddSectorPanel');
    const sectorList = document.getElementById('ddSectorList');
    const sectorLabel = document.querySelector('.dd-sector-label');
    
    // Hoisted so selectSector (below) can close the dropdown too.
    let toggleDropdown = () => {};
    if (sectorTrigger && sectorPanel) {
      // Populate sector list from the single sector list (json.sectors)
      const sectorList = document.getElementById('ddSectorList');
      if (sectorList) {
        sectorList.innerHTML = `
          <div class="dd-sector-option" data-sector="" role="option" tabindex="-1" aria-selected="true">All sectors</div>
          ${SECTORS.map(s =>
            `<div class="dd-sector-option" data-sector="${esc(s)}" role="option" tabindex="-1" aria-selected="false">${esc(s)}</div>`
          ).join('')}
        `;
      }

      // Toggle dropdown
      toggleDropdown = (open) => {
        const isOpen = sectorPanel.hidden === false;
        if (open !== undefined) {
          sectorPanel.hidden = !open;
        } else {
          sectorPanel.hidden = isOpen;
        }
        sectorTrigger.setAttribute('aria-expanded', !sectorPanel.hidden);
        if (!sectorPanel.hidden) {
          // Focus first option or selected
          const selected = sectorPanel.querySelector('[aria-selected="true"]');
          if (selected) selected.focus();
        }
      };

      sectorTrigger.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleDropdown();
      });

      // Close on outside click
      document.addEventListener('click', (e) => {
        if (!sectorTrigger.contains(e.target) && !sectorPanel.contains(e.target)) {
          if (!sectorPanel.hidden) toggleDropdown(false);
        }
      });

      // Keyboard navigation
      sectorTrigger.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          toggleDropdown(false);
          sectorTrigger.focus();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          toggleDropdown(true);
        }
      });

      // Keyboard navigation within dropdown
      sectorPanel.addEventListener('keydown', (e) => {
        const options = sectorPanel.querySelectorAll('.dd-sector-option');
        const current = sectorPanel.querySelector('[aria-selected="true"]');
        let index = Array.from(options).indexOf(document.activeElement);
        
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          const next = options[(Array.from(options).indexOf(document.activeElement) + 1) % options.length];
          next.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          const prev = options[(Array.from(options).indexOf(document.activeElement) - 1 + options.length) % options.length];
          prev.focus();
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          const selected = document.activeElement;
          if (selected.classList.contains('dd-sector-option')) {
            selectSector(selected.dataset.sector);
          }
        } else if (e.key === 'Escape') {
          toggleDropdown(false);
          sectorTrigger.focus();
        }
      });

      // Click on sector option
      sectorPanel.addEventListener('click', (e) => {
        const option = e.target.closest('.dd-sector-option');
        if (option) {
          selectSector(option.dataset.sector);
        }
      });
    }

    // Sector selection handler
    const selectSector = (sector) => {
      activeSector = sector;
      currentPage = 1; // Reset to page 1 on sector change
      currentPage = 1; // Reset to page 1 on sector change
      const options = sectorPanel.querySelectorAll('.dd-sector-option');
      options.forEach(opt => {
        opt.setAttribute('aria-selected', opt.dataset.sector === sector);
      });

      // Update trigger label
      if (sector) {
        const sectorName = sectorPanel.querySelector(`[data-sector="${esc(sector)}"]`)?.textContent || sector;
        sectorLabel.textContent = `Sector: ${sectorName}`;
        sectorTrigger.classList.add('active');
      } else {
        sectorLabel.textContent = 'Sector';
        sectorTrigger.classList.remove('active');
      }

      // Update aria-selected
      const sectorOptions = sectorPanel.querySelectorAll('.dd-sector-option');
      sectorOptions.forEach(opt => {
        opt.setAttribute('aria-selected', opt.dataset.sector === sector);
      });

      toggleDropdown(false);
      updateClearButtonVisibility();
      draw();
    };

    // Close dropdown on Escape
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !sectorPanel.hidden) {
        sectorPanel.hidden = true;
        sectorTrigger.setAttribute('aria-expanded', 'false');
        sectorTrigger.focus();
      }
    });

    // Close on outside click
    document.addEventListener('click', (e) => {
      if (sectorTrigger && sectorPanel && 
          !sectorTrigger.contains(e.target) && 
          !sectorPanel.contains(e.target)) {
        sectorPanel.hidden = true;
        sectorTrigger.setAttribute('aria-expanded', 'false');
      }
    });

    // Clear button functionality
    const clearBtn = document.getElementById('ddSearchClear');
    const searchInput = document.getElementById('ddSearch');
    
    const updateClearButtonVisibility = () => {
      const hasSearch = searchInput.value.trim() !== '';
      const hasFilter = activeCategory !== 'All' || activeSector !== '';
      clearBtn.hidden = !(hasSearch || hasFilter);
    };

    const clearAll = () => {
      searchInput.value = '';
      activeQuery = '';
      activeCategory = 'All';
      activeSector = '';
      currentPage = 1;
      currentPage = 1;
      
      // Reset tabs
      document.querySelectorAll('.dd-tab').forEach(b => {
        b.classList.toggle('active', b.dataset.cat === 'All');
      });
      activeCategory = 'All';
      
      // Reset sector
      activeSector = '';
      const options = document.querySelectorAll('#ddSectorList .dd-sector-option');
      options.forEach(opt => opt.setAttribute('aria-selected', opt.dataset.sector === ''));
      const sectorLabel = document.querySelector('.dd-sector-label');
      if (sectorLabel) sectorLabel.textContent = 'Sector';
      const sectorTrigger = document.getElementById('ddSectorTrigger');
      if (sectorTrigger) sectorTrigger.classList.remove('active');
      const options_list = document.querySelectorAll('#ddSectorList .dd-sector-option');
      options_list.forEach(opt => opt.setAttribute('aria-selected', opt.dataset.sector === ''));
      
      draw();
      updateClearButtonVisibility();
      searchInput.focus();
    };

    clearBtn?.addEventListener('click', clearAll);

    // Update clear button visibility on search input
    searchInput.addEventListener('input', () => {
      activeQuery = searchInput.value.trim().toLowerCase();
      currentPage = 1; // Reset to page 1 on search
      updateClearButtonVisibility();
      draw();
    });

    // Initial visibility
    updateClearButtonVisibility();
  };

  function renderSectors(sectors){
    const wrap = document.getElementById('ddSectors');
    if(!wrap) return;
    wrap.innerHTML = sectors.map(s => `<button type="button" class="dd-sector-chip">${s}</button>`).join('');
    wrap.addEventListener('click', (e) => {
      const chip = e.target.closest('.dd-sector-chip');
      if(!chip) return;
      document.getElementById('ddSearch').value = chip.textContent;
      activeQuery = chip.textContent.toLowerCase();
      activeCategory = 'All';
      document.querySelectorAll('.dd-tab').forEach(b => b.classList.toggle('active', b.dataset.cat === 'All'));
      draw();
      document.getElementById('ddGrid').scrollIntoView({ behavior:'smooth', block:'start' });
    });
  }

  async function init(){
    /* Standalone /portal/<id>/ pages load this file only for the chart
       builders exposed below; they have no catalogue to draw. */
    if(!document.getElementById('ddGrid')) return;
    const res = await fetch(ROOT + 'data/data-division.json');
    const json = await res.json();
    ALL_ITEMS = json.items;
    SECTORS = Array.isArray(json.sectors) ? json.sectors.slice() : [];
    const categories = [...new Set(ALL_ITEMS.map(i => i.category))];
    wireFilters(categories);
    renderSectors(SECTORS);
    wireLightboxClose();
    wireDetailModal();
    await ddFontsReady();
    draw();
    openFromHash();

    // Handle Projects/Portal tab switching - resize charts when Portal tab becomes visible
    const tabSwitcher = document.querySelector('.dd-tab-switcher');
    if(tabSwitcher){
      tabSwitcher.addEventListener('click', (e) => {
        const btn = e.target.closest('.dd-tab-btn');
        if(!btn) return;
        const view = btn.dataset.view;
        const portalPanel = document.getElementById('ddPortalPanel');
        const projectsPanel = document.getElementById('ddProjectsPanel');
        if(view === 'portal'){
          projectsPanel.hidden = true;
          portalPanel.hidden = false;
          // Resize charts after panel is visible
          requestAnimationFrame(() => {
            chartInstances.forEach(chart => chart.resize());
          });
        } else {
          portalPanel.hidden = true;
          projectsPanel.hidden = false;
        }
      });
    }
    // Resize charts when Portal is shown without a click (hash, back/forward, hero buttons)
    window.addEventListener('dd:portal-shown', () => {
      requestAnimationFrame(() => {
        chartInstances.forEach(chart => { try { chart.resize(); } catch (err) {} });
      });
    });
  }

  document.addEventListener('partials:ready', init);

  /* Test hook for the chart-type harness: exposes the shared builders so a
     test page can render every chartType through the real code path. */
  try {
    window.__ddCharts = {
      buildChartConfig, validateChartItem, normalizeChartItem, ddTypeName, DD_PALETTE,
      modalTableHtml, modalDetailsHtml, formatValue
    };
  } catch(err) {}
})();
