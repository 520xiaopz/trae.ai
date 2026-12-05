(() => {
  'use strict';

  const bootstrapNode = document.getElementById('bootstrap');
  if (!bootstrapNode) return;

  const initial = JSON.parse(bootstrapNode.textContent);
  const DAYS = Array.isArray(window.__DAYS__) ? window.__DAYS__ : [];
  const SITE = window.__SITE__ || { name: 'AI 热榜', url: '' };

  const SOURCE_META = {
    github: {
      name: 'GitHub',
      icon: 'GH',
      color: '#a78bfa',
      link: 'https://github.com/trending',
      linkLabel: '查看原榜',
      action: '阅读原文',
    },
    hn: {
      name: 'Hacker News',
      icon: 'HN',
      color: '#ff8a4c',
      link: 'https://news.ycombinator.com/',
      linkLabel: '查看原站',
      action: '阅读原文',
    },
    hf: {
      name: 'Hugging Face',
      icon: 'HF',
      color: '#ffd166',
      link: 'https://huggingface.co/models?sort=trending',
      linkLabel: '查看原榜',
      action: '查看模型',
    },
  };

  const state = {
    data: initial,
    source: new URLSearchParams(location.search).get('src') || 'all',
    tag: new URLSearchParams(location.search).get('tag') || '',
    date: initial.date,
    historyCache: new Map([[initial.date, initial]]),
    shareItem: null,
    shareBlob: null,
    shareUrl: '',
    previewUrl: '',
    lastFocus: null,
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const escapeHtml = (value) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const ICONS = {
    share:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
    arrow:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>',
    close:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    copy:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>',
    download:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M4 19h16"/></svg>',
    image:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5L5 20"/></svg>',
    info:
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7h.01"/></svg>',
  };

  function formatMonthDay(dateString) {
    const [, month, day] = dateString.split('-').map(Number);
    return `${month}月${day}日`;
  }

  function formatShortDate(dateString) {
    const [, month, day] = dateString.split('-').map(Number);
    return `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
  }

  function weekdayShort(dateString) {
    return new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(
      new Date(`${dateString}T12:00:00+08:00`),
    );
  }

  function itemShareUrl(item) {
    const base = (SITE.url || `${location.origin}/`).replace(/\/+$/, '');
    return `${base}/i/${item.slug}.html`;
  }

  function deltaMarkup(item) {
    if (item.status === 'new') {
      return '<span class="delta new" title="本期新上榜">NEW</span>';
    }
    if (item.status === 'up') {
      return `<span class="delta up" title="较上一期上升 ${item.delta} 名">↑${item.delta}</span>`;
    }
    if (item.status === 'down') {
      return `<span class="delta down" title="较上一期下降 ${Math.abs(item.delta)} 名">↓${Math.abs(item.delta)}</span>`;
    }
    return '<span class="delta same" title="较上一期排名持平">—</span>';
  }

  function renderCard(item, source) {
    const meta = SOURCE_META[item.source] || source;
    const isTop = item.rank <= 3;
    const tags = (item.tags || [])
      .map(
        (tag) =>
          `<button class="tag tag-btn${state.tag === tag ? ' is-active' : ''}" type="button" data-tag="${escapeHtml(tag)}" aria-label="筛选标签 ${escapeHtml(tag)}">${escapeHtml(tag)}</button>`,
      )
      .join('');
    const metrics = (item.metrics || [])
      .map(
        (metric) =>
          `<span class="metric">${escapeHtml(metric.label)} <strong>${escapeHtml(metric.value)}</strong></span>`,
      )
      .join('');
    const what = item.what || item.summary || '';
    const principle = item.principle;
    const whyHot = item.why_hot;
    const reception = item.reception || '';
    const receptionEmpty =
      !reception || reception === '暂无公开评价' || !item.reception_source;
    const principleBlock = principle
      ? `<div class="card-principle${principle === '原文未说明' ? ' is-muted' : ''}">
          <span class="card-label">原理</span>
          <p>${escapeHtml(principle)}</p>
        </div>`
      : '';
    const whyBlock = whyHot
      ? `<p class="card-why"><span class="card-label">为什么火</span>${escapeHtml(whyHot)}</p>`
      : '';
    const receptionBlock = reception
      ? `<div class="card-reception${receptionEmpty ? ' is-empty' : ''}">
          <span class="card-label">圈内评价</span>
          <span class="reception-text">${escapeHtml(reception)}</span>
          ${
            !receptionEmpty && item.reception_source
              ? `<a class="reception-source" href="${escapeHtml(item.reception_source)}" target="_blank" rel="noopener">来源 ↗</a>`
              : ''
          }
        </div>`
      : '';

    const discuss =
      item.discussUrl && item.discussUrl !== item.url
        ? `<a class="action-muted" href="${escapeHtml(item.discussUrl)}" target="_blank" rel="noopener">HN 讨论</a>`
        : '';

    return `
      <li class="card${isTop ? ' is-top' : ''}" id="${escapeHtml(item.id)}" style="--source-color:${meta.color}">
        <div class="rank-col">
          <span class="rank-num">${item.rank}</span>
        </div>
        <div class="card-body">
          <div class="card-top">
            <span class="source-pill">${escapeHtml(meta.name)}</span>
            ${tags}
          </div>
          <h3 class="card-title"><a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.title)}</a></h3>
          <div class="card-metrics">${metrics}</div>
          <p class="card-what">${escapeHtml(what)}</p>
          ${principleBlock}
          ${whyBlock}
          ${receptionBlock}
          <div class="card-actions">
            ${deltaMarkup(item)}
            <a class="action-link" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(meta.action)} ${ICONS.arrow}</a>
            ${discuss}
            <button class="share-btn" type="button" data-share="${escapeHtml(item.id)}" aria-label="分享 ${escapeHtml(item.title)}">
              ${ICONS.share}<span>分享</span>
            </button>
          </div>
        </div>
      </li>`;
  }

  function renderSourceSection(source) {
    const meta = SOURCE_META[source.key] || {};
    return `
      <section class="source-section" data-source="${source.key}">
        <div class="source-head" data-source="${source.key}">
          <span class="source-icon">${meta.icon || source.key.slice(0, 2).toUpperCase()}</span>
          <div class="source-title">
            <h2>${escapeHtml(source.name)}</h2>
            <p>${escapeHtml(source.subtitle)}</p>
          </div>
          <a class="source-link" href="${meta.link || '#'}" target="_blank" rel="noopener">${meta.linkLabel || '查看'} ↗</a>
        </div>
        <ol class="cards">
          ${source.items.map((item) => renderCard(item, source)).join('')}
        </ol>
      </section>`;
  }

  function renderFeed() {
    const feed = $('#feed');
    const data = state.data;
    let sources =
      state.source === 'all'
        ? data.sources
        : data.sources.filter((source) => source.key === state.source);

    if (state.tag) {
      sources = sources
        .map((source) => ({
          ...source,
          items: (source.items || []).filter((item) => (item.tags || []).includes(state.tag)),
        }))
        .filter((source) => source.items.length);
    }

    feed.innerHTML = sources.length
      ? sources.map(renderSourceSection).join('')
      : `<div class="empty">${state.tag ? '没有匹配该标签的条目。' : '这一天还没有收录内容。'}</div>`;

    $$('.share-btn', feed).forEach((button) => {
      button.addEventListener('click', () => {
        const item = findItem(button.dataset.share);
        if (item) openShare(item);
      });
    });

    $$('.tag-btn', feed).forEach((button) => {
      button.addEventListener('click', () => {
        const tag = button.dataset.tag || '';
        state.tag = state.tag === tag ? '' : tag;
        const url = new URL(location.href);
        if (state.tag) url.searchParams.set('tag', state.tag);
        else url.searchParams.delete('tag');
        history.replaceState(null, '', url);
        renderFilters();
        renderFeed();
      });
    });
  }

  function findItem(id) {
    for (const source of state.data.sources) {
      const item = source.items.find((entry) => entry.id === id);
      if (item) return item;
    }
    return null;
  }

  function renderFilters() {
    const data = state.data;
    const total = data.stats?.total || data.sources.reduce((sum, source) => sum + source.items.length, 0);
    const tagCount = state.tag
      ? data.sources.reduce(
          (sum, source) =>
            sum + source.items.filter((item) => (item.tags || []).includes(state.tag)).length,
          0,
        )
      : 0;
    const chips = [
      `<button class="filter-chip${state.source === 'all' ? ' active' : ''}" type="button" data-filter="all">
        <span>全部</span><span class="count">${total}</span>
      </button>`,
      state.tag
        ? `<button class="filter-chip tag-filter active" type="button" data-clear-tag aria-label="清除标签筛选">
            <span>标签：${escapeHtml(state.tag)}</span><span class="count">${tagCount} ×</span>
          </button>`
        : '',
      ...data.sources.map((source) => {
        const meta = SOURCE_META[source.key];
        return `<button class="filter-chip${state.source === source.key ? ' active' : ''}" type="button" data-filter="${source.key}">
          <span class="src-dot ${source.key}"></span><span>${escapeHtml(source.name)}</span><span class="count">${source.items.length}</span>
        </button>`;
      }),
    ];
    $('#filters').innerHTML = chips.join('');
    $$('#filters .filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (chip.dataset.clearTag !== undefined) {
          state.tag = '';
          const url = new URL(location.href);
          url.searchParams.delete('tag');
          history.replaceState(null, '', url);
          renderFilters();
          renderFeed();
          return;
        }
        state.source = chip.dataset.filter;
        const url = new URL(location.href);
        if (state.source === 'all') url.searchParams.delete('src');
        else url.searchParams.set('src', state.source);
        history.replaceState(null, '', url);
        renderFilters();
        renderFeed();
      });
    });
  }

  function renderDates() {
    const strip = $('#dateStrip');
    if (!DAYS.length) {
      strip.innerHTML = '';
      return;
    }
    strip.innerHTML = DAYS.map(
      (day) => `
        <button class="date-chip${day.date === state.date ? ' active' : ''}" type="button" data-date="${day.date}" aria-pressed="${day.date === state.date}">
          <strong>${formatShortDate(day.date)}</strong>${weekdayShort(day.date)}
        </button>`,
    ).join('');

    $$('.date-chip', strip).forEach((chip) => {
      chip.addEventListener('click', () => selectDate(chip.dataset.date));
    });

    const latest = DAYS[0]?.date;
    const link = $('#historyLatest');
    if (link) {
      link.hidden = state.date === latest;
      link.onclick = (event) => {
        event.preventDefault();
        selectDate(latest);
      };
    }
  }

  function renderHero() {
    const data = state.data;
    const dateLabel = `${formatMonthDay(data.date)} · ${data.weekday}`;
    $('#heroDate').textContent = dateLabel;
    $('#heroTotal').textContent = `${data.stats?.total ?? 0} 条`;
    $('#heroUpdated').textContent = `更新于 ${data.generatedLabel || ''}`;
    $('#firstRunNote').hidden = Boolean(data.hasPrevious);
    document.title = `${formatMonthDay(state.date)} AI 热榜｜GitHub、HN、Hugging Face 今日 AI 热点`;
  }

  function renderAll() {
    renderHero();
    renderDates();
    renderFilters();
    renderFeed();
  }

  async function selectDate(date) {
    if (!date || date === state.date) return;
    const feed = $('#feed');
    feed.classList.add('loading');

    try {
      let data = state.historyCache.get(date);
      if (!data) {
        const response = await fetch(`data/daily/${date}.json`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        data = await response.json();
        state.historyCache.set(date, data);
      }
      state.data = data;
      state.date = date;

      const url = new URL(location.href);
      if (date === initial.date) url.searchParams.delete('d');
      else url.searchParams.set('d', date);
      history.replaceState(null, '', url);

      renderAll();
      feed.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      showToast('历史榜单加载失败，请稍后再试');
      console.error(error);
      renderAll();
    } finally {
      feed.classList.remove('loading');
    }
  }

  /* ----------------------------- share card ----------------------------- */

  function roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    const tokens = String(text).match(/[A-Za-z0-9][A-Za-z0-9_.+\-/#@]*|\s+|[\s\S]/g) || [];
    const lines = [];
    let index = 0;
    let truncated = false;

    while (index < tokens.length) {
      let line = '';
      while (index < tokens.length) {
        const test = line + tokens[index];
        if (line && ctx.measureText(test).width > maxWidth) break;
        line = test;
        index += 1;
      }
      lines.push(line.replace(/\s+$/, ''));
      if (lines.length >= maxLines && index < tokens.length) {
        truncated = true;
        break;
      }
    }

    if (truncated && lines.length) {
      let last = lines[lines.length - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[lines.length - 1] = `${last}…`;
    }
    return lines;
  }

  function drawShareCard(item) {
    const meta = SOURCE_META[item.source];
    const width = 1080;
    const height = 1350;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const pad = 76;

    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#0a1020');
    bg.addColorStop(0.55, '#0b1428');
    bg.addColorStop(1, '#080c18');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(940, 120, 20, 940, 120, 620);
    glow.addColorStop(0, `${meta.color}55`);
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, 760);

    const glow2 = ctx.createRadialGradient(80, 1180, 20, 80, 1180, 520);
    glow2.addColorStop(0, 'rgba(34,211,238,0.18)');
    glow2.addColorStop(1, 'transparent');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 700, width, height - 700);

    ctx.strokeStyle = 'rgba(148,163,184,0.07)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= width; x += 72) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y <= height; y += 72) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Watermark rank
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = '#ffffff';
    ctx.font = '850 420px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(String(item.rank).padStart(2, '0'), width - 36, 180);
    ctx.restore();

    // Brand
    const markGradient = ctx.createLinearGradient(pad, 66, pad + 64, 130);
    markGradient.addColorStop(0, '#8b5cf6');
    markGradient.addColorStop(0.55, '#4f8dff');
    markGradient.addColorStop(1, '#22d3ee');
    ctx.fillStyle = markGradient;
    roundRect(ctx, pad, 66, 64, 64, 18);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 26px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AI', pad + 32, 99);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f2f5ff';
    ctx.font = '750 34px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillText('AI 热榜', pad + 84, 72);
    ctx.fillStyle = '#6c7a94';
    ctx.font = '600 17px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillText('DAILY AI PULSE', pad + 84, 114);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#8b98b2';
    ctx.font = '500 24px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillText(`${formatMonthDay(state.date)} · ${state.data.weekday}`, width - pad, 80);

    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.beginPath();
    ctx.moveTo(pad, 166);
    ctx.lineTo(width - pad, 166);
    ctx.stroke();

    // Source + rank
    const pillText = `${meta.name} · 第 ${item.rank} 名`;
    ctx.font = '650 25px "PingFang SC", "Noto Sans SC", sans-serif';
    const pillWidth = ctx.measureText(pillText).width + 40;
    ctx.fillStyle = `${meta.color}1f`;
    roundRect(ctx, pad, 204, pillWidth, 48, 14);
    ctx.fill();
    ctx.strokeStyle = `${meta.color}55`;
    ctx.stroke();
    ctx.fillStyle = meta.color;
    ctx.textAlign = 'left';
    ctx.fillText(pillText, pad + 20, 216);

    // Title
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 64px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    const titleLines = wrapLines(ctx, item.title, width - pad * 2, 3);
    let y = 300;
    for (const line of titleLines) {
      ctx.fillText(line, pad, y);
      y += 82;
    }

    // Summary
    ctx.fillStyle = '#a8b5cd';
    ctx.font = '400 33px "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';
    const summaryLines = wrapLines(ctx, item.summary, width - pad * 2, 5);
    y = Math.max(y + 26, 660);
    for (const line of summaryLines) {
      ctx.fillText(line, pad, y);
      y += 54;
    }

    // Metrics
    y = Math.min(Math.max(y + 34, 1010), 1080);
    let x = pad;
    for (const metric of item.metrics.slice(0, 3)) {
      const label = `${metric.label} ${metric.value}`;
      ctx.font = '600 24px "PingFang SC", "Noto Sans SC", sans-serif';
      const w = ctx.measureText(label).width + 36;
      if (x + w > width - pad) break;
      ctx.fillStyle = 'rgba(255,255,255,0.055)';
      roundRect(ctx, x, y, w, 46, 12);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.14)';
      ctx.stroke();
      ctx.fillStyle = '#c4cfe4';
      ctx.fillText(label, x + 18, y + 11);
      x += w + 10;
    }

    // Footer
    const footY = 1200;
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.beginPath();
    ctx.moveTo(pad, footY);
    ctx.lineTo(width - pad, footY);
    ctx.stroke();

    ctx.fillStyle = '#7f8ca6';
    ctx.font = '500 23px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillText('每天汇总 AI 圈最热的事', pad, footY + 34);

    const domain = (SITE.url || location.host || 'AI 热榜').replace(/^https?:\/\//, '').replace(/\/+$/, '');
    ctx.textAlign = 'right';
    ctx.fillStyle = meta.color;
    ctx.font = '600 23px "PingFang SC", "Noto Sans SC", sans-serif';
    ctx.fillText(domain, width - pad, footY + 34);

    return canvas;
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve) => {
      if (canvas.toBlob) canvas.toBlob(resolve, 'image/png');
      else resolve(null);
    });
  }

  async function openShare(item) {
    state.shareItem = item;
    state.lastFocus = document.activeElement;
    state.shareUrl = itemShareUrl(item);

    const modal = $('#shareModal');
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';

    const canvas = drawShareCard(item);
    const blob = await canvasToBlob(canvas);
    state.shareBlob = blob;

    const image = $('#shareImage');
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/png');
    image.src = state.previewUrl;

    $('#shareTitle').textContent = `分享 · ${SOURCE_META[item.source].name} 第 ${item.rank} 名`;
    $('#shareNative').hidden = false;

    const canShareFiles =
      typeof File !== 'undefined' &&
      typeof navigator.canShare === 'function' &&
      blob &&
      navigator.canShare({ files: [new File([blob], 'ai-hot.png', { type: 'image/png' })] });
    if (!canShareFiles) {
      $('#shareNative').hidden = true;
    }

    setTimeout(() => $('.sheet-close', modal)?.focus(), 60);
  }

  function closeModal(modal) {
    if (!modal || !modal.classList.contains('open')) return;
    modal.classList.remove('open');
    if (!document.querySelector('.modal.open')) document.body.style.overflow = '';
    if (state.previewUrl) {
      URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = '';
    }
    state.shareBlob = null;
    state.shareItem = null;
    if (state.lastFocus && typeof state.lastFocus.focus === 'function') {
      state.lastFocus.focus({ preventScroll: true });
    }
  }

  function showToast(message) {
    const toast = $('#toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => toast.classList.remove('show'), 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      area.remove();
      return ok;
    }
  }

  async function shareImage() {
    if (!state.shareItem || !state.shareBlob) return;
    const file = new File([state.shareBlob], `ai-hot-${state.shareItem.rank}.png`, {
      type: 'image/png',
    });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `AI 热榜 · ${state.shareItem.title}`,
          text: state.shareItem.summary,
          files: [file],
        });
        return;
      }
    } catch (error) {
      if (error?.name === 'AbortError') return;
    }
    downloadImage();
  }

  function downloadImage() {
    if (!state.shareItem || !state.shareBlob) return;
    const link = document.createElement('a');
    link.href = URL.createObjectURL(state.shareBlob);
    link.download = `ai-hot-${state.shareItem.rank}-${state.shareItem.slug}.png`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    showToast('分享图已保存');
  }

  async function shareLink() {
    if (!state.shareItem) return;
    const payload = {
      title: `AI 热榜 · ${state.shareItem.title}`,
      text: state.shareItem.summary,
      url: state.shareUrl,
    };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    const ok = await copyText(state.shareUrl);
    showToast(ok ? '链接已复制，可直接分享' : '复制失败，请手动复制');
  }

  /* ----------------------------- init ----------------------------- */

  function bindEvents() {
    $$('[data-about]').forEach((button) => {
      button.addEventListener('click', () => {
        state.lastFocus = document.activeElement;
        $('#aboutModal').classList.add('open');
        document.body.style.overflow = 'hidden';
        setTimeout(() => $('.sheet-close', $('#aboutModal'))?.focus(), 60);
      });
    });

    $('#shareSiteBtn').addEventListener('click', async () => {
      const url = (SITE.url || location.href).replace(/\/+$/, '');
      if (navigator.share) {
        try {
          await navigator.share({
            title: 'AI 热榜 · 每天读懂 AI 圈最热的事',
            text: 'GitHub、Hacker News、Hugging Face 三源每日精选，附中文解读与排名变化。',
            url,
          });
          return;
        } catch (error) {
          if (error?.name === 'AbortError') return;
        }
      }
      const ok = await copyText(url);
      showToast(ok ? '站点链接已复制' : '复制失败，请手动复制');
    });

    $$('.modal').forEach((modal) => {
      $('.modal-backdrop', modal)?.addEventListener('click', () => closeModal(modal));
      $$('[data-close]', modal).forEach((button) =>
        button.addEventListener('click', () => closeModal(modal)),
      );
    });

    $('#shareNative').addEventListener('click', shareImage);
    $('#shareDownload').addEventListener('click', downloadImage);
    $('#shareCopy').addEventListener('click', async () => {
      const ok = await copyText(state.shareUrl);
      showToast(ok ? '链接已复制，社交平台会自动生成 OG 卡片' : '复制失败，请手动复制');
    });
    $('#shareViaLink').addEventListener('click', shareLink);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        $$('.modal.open').forEach(closeModal);
      }
    });

    // Native share support changes the available actions.
    if (!navigator.share) {
      $('#shareViaLink').hidden = true;
    }
  }

  function hydrateFromQuery() {
    const params = new URLSearchParams(location.search);
    const source = params.get('src');
    if (source && ['github', 'hn', 'hf'].includes(source)) state.source = source;
    const date = params.get('d');
    if (date && date !== initial.date) {
      selectDate(date);
    } else {
      renderAll();
    }
  }

  bindEvents();
  hydrateFromQuery();

  window.__AI_HOT__ = { state, drawShareCard };
})();
