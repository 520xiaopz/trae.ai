import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  ROOT,
  DATA_DIR,
  DAILY_DIR,
  readJson,
  writeJson,
} from './lib.mjs';

const DIST = path.join(ROOT, 'dist');
const SITE_DIR = path.join(ROOT, 'site');
const CONFIG = readJson(path.join(ROOT, 'site.config.json'), {});
const SITE_URL = (process.env.SITE_URL || CONFIG.siteUrl || '').replace(/\/+$/, '');
const SITE_NAME = 'AI 热榜';

const SOURCE_META = {
  github: { name: 'GitHub', short: 'GitHub', icon: 'GH', color: '#a78bfa', action: '阅读原文' },
  hn: { name: 'Hacker News', short: 'Hacker News', icon: 'HN', color: '#ff8a4c', action: '阅读原文' },
  hf: { name: 'Hugging Face', short: 'Hugging Face', icon: 'HF', color: '#ffd166', action: '查看模型' },
};

const latest = readJson(path.join(DATA_DIR, 'latest.json'));
const daysIndex = readJson(path.join(DATA_DIR, 'days.json'), { days: [] });
if (!latest) throw new Error('data/latest.json not found. Run `npm run fetch` first.');

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const escapeXml = escapeHtml;

function absolute(pathname) {
  return SITE_URL ? `${SITE_URL}${pathname}` : pathname;
}

function monthDay(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}

function allItems(data) {
  return data.sources.flatMap((source) => source.items);
}

function metaDescription(data) {
  const top = data.sources
    .map((source) => source.items[0])
    .filter(Boolean)
    .slice(0, 3)
    .map((item) => item.title)
    .join('、');
  return `${monthDay(data.date)} AI 热榜：收录 ${data.stats?.total ?? 0} 条热事，包括 ${top} 等。每天汇总 GitHub、Hacker News、Hugging Face 的 AI 热门内容，附中文解读、排名变化与原文链接。`;
}

function commonHead({ title, description, image, url, type = 'website' }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#060911">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(absolute(url))}">
  <meta property="og:type" content="${type}">
  <meta property="og:site_name" content="${escapeHtml(SITE_NAME)}">
  <meta property="og:locale" content="zh_CN">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(absolute(url))}">
  <meta property="og:image" content="${escapeHtml(absolute(image))}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escapeHtml(title)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(absolute(image))}">
  <link rel="icon" href="${url.startsWith('/i/') ? '../' : ''}assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="${url.startsWith('/i/') ? '../' : ''}assets/apple-touch-icon.png">
  <link rel="manifest" href="${url.startsWith('/i/') ? '../' : ''}manifest.webmanifest">
  <link rel="stylesheet" href="${url.startsWith('/i/') ? '../' : ''}assets/style.css">
</head>`;
}

function brandMarkup(href = './') {
  return `<a class="brand" href="${href}">
    <span class="brand-mark">AI</span>
    <span class="brand-copy">
      <span class="brand-name">AI 热榜</span>
      <span class="brand-sub">Daily AI Pulse</span>
    </span>
  </a>`;
}

const ICONS = {
  share:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/></svg>',
  info:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 10v6M12 7h.01"/></svg>',
  close:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
};

function modalMarkup() {
  return `
  <div class="modal" id="shareModal" role="dialog" aria-modal="true" aria-labelledby="shareTitle">
    <div class="modal-backdrop"></div>
    <div class="sheet">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <h2 id="shareTitle">分享卡片</h2>
        <button class="sheet-close" type="button" data-close aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="share-preview"><img id="shareImage" alt="分享卡片预览"></div>
      <p class="share-hint">分享图已带今日排名与中文解读。直接分享链接时，微信、X、飞书、Telegram 等平台会自动读取每条内容独立的 OG 预览卡片。</p>
      <div class="share-actions">
        <button class="btn primary full" type="button" id="shareNative">分享图片</button>
        <button class="btn" type="button" id="shareDownload">保存图片</button>
        <button class="btn" type="button" id="shareCopy">复制链接</button>
        <button class="btn full" type="button" id="shareViaLink">分享链接</button>
      </div>
    </div>
  </div>

  <div class="modal" id="aboutModal" role="dialog" aria-modal="true" aria-labelledby="aboutTitle">
    <div class="modal-backdrop"></div>
    <div class="sheet">
      <div class="sheet-grab"></div>
      <div class="sheet-head">
        <h2 id="aboutTitle">关于数据与排名</h2>
        <button class="sheet-close" type="button" data-close aria-label="关闭">${ICONS.close}</button>
      </div>
      <div class="about-body">
        <h3>数据来自哪里</h3>
        <ul>
          <li><a href="https://github.com/trending" target="_blank" rel="noopener">GitHub Trending</a>：日榜与周榜，筛选 AI 相关仓库。</li>
          <li><a href="https://news.ycombinator.com/" target="_blank" rel="noopener">Hacker News</a>：通过 Algolia 公开 API 获取近 24 小时的 AI 热帖。</li>
          <li><a href="https://huggingface.co/models?sort=trending" target="_blank" rel="noopener">Hugging Face</a>：按 trendingScore 排序的热门模型。</li>
        </ul>
        <h3>怎么排的</h3>
        <p>三个来源各自成榜：GitHub 按趋势顺序（日榜优先，周榜补足），Hacker News 按热度分，Hugging Face 按趋势分。不同来源之间不做强行混排。</p>
        <h3>排名变化</h3>
        <p>与上一天的数据快照对比同一来源内的名次：</p>
        <div class="about-legend">
          <span class="delta up">↑2</span><span class="delta down">↓1</span><span class="delta new">NEW</span><span class="delta same">—</span>
        </div>
        <p>首期榜单没有上一日快照，因此全部标记为 NEW；从第二期开始展示升降。</p>
        <h3>中文说明</h3>
        <p>每条的一句话中文说明基于公开标题、简介、标签与热度数据，经机器翻译和规则整理生成，仅作导读，细节请以原文为准。</p>
        <h3>更新机制</h3>
        <p>每天 08:00（北京时间）抓取三个来源，生成静态数据快照与页面，再发布上线。页面底部会显示本期生成时间。</p>
        <p style="margin-top:14px;color:#66738c">© ${new Date().getFullYear()} AI 热榜 · 数据版权归原作者与平台所有</p>
      </div>
    </div>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>`;
}

function indexHtml() {
  const data = latest;
  const description = metaDescription(data);
  const title = `${monthDay(data.date)} AI 热榜｜GitHub、HN、Hugging Face 今日 AI 热点`;
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `AI 热榜 ${data.date}`,
    itemListElement: allItems(data)
      .slice(0, 10)
      .map((item, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: item.title,
        url: item.url,
      })),
  };

  return `${commonHead({
    title,
    description,
    image: '/og/home.png',
    url: '/',
    type: 'website',
  })}
<body>
  <div class="shell">
    <header class="topbar">
      ${brandMarkup('./')}
      <div class="topbar-actions">
        <button class="icon-btn" type="button" id="shareSiteBtn" aria-label="分享本站">${ICONS.share}</button>
        <button class="icon-btn" type="button" data-about aria-label="关于数据与排名">${ICONS.info}</button>
      </div>
    </header>

    <section class="hero">
      <span class="eyebrow"><span class="dot"></span>每日 AI 热点 · 三源精选</span>
      <h1>今天，<span class="grad">AI 圈</span><br>在聊什么？</h1>
      <p class="hero-lead">从 GitHub Trending、Hacker News、Hugging Face 里挑出每天最热的项目、讨论和模型，用四段中文讲清它是什么、原理、为什么火、圈内怎么评价。</p>
      <div class="hero-meta">
        <span class="meta-pill"><strong id="heroDate">${escapeHtml(`${monthDay(data.date)} · ${data.weekday}`)}</strong><span class="sep"></span><span id="heroTotal">${data.stats?.total ?? 0} 条</span></span>
        <span class="meta-pill"><span class="src-dot gh"></span>GitHub<span class="sep"></span><span class="src-dot hn"></span>HN<span class="sep"></span><span class="src-dot hf"></span>HF</span>
        <span class="meta-pill" id="heroUpdated">更新于 ${escapeHtml(data.generatedLabel || '')}</span>
      </div>
      <div class="first-run-note" id="firstRunNote" hidden>
        ${ICONS.info}
        <span>这是首期快照：本期条目全部标记为 NEW。明天起，榜单会显示与前一天相比的排名升降。</span>
      </div>
    </section>

    <section class="history">
      <div class="history-head">
        <span class="history-title">榜单日期</span>
        <a class="history-latest" id="historyLatest" href="#" hidden>回到最新 →</a>
      </div>
      <div class="date-strip" id="dateStrip"></div>
    </section>
  </div>

  <div class="filters-wrap">
    <div class="shell">
      <nav class="filters" id="filters" aria-label="按来源筛选"></nav>
    </div>
  </div>

  <main class="shell">
    <div class="feed" id="feed">
      <div class="skeleton"></div>
      <div class="skeleton" style="margin-top:12px"></div>
      <div class="skeleton" style="margin-top:12px"></div>
    </div>
  </main>

  <footer class="site-footer shell">
    <div class="footer-brand"><span class="brand-mark">AI</span>AI 热榜</div>
    <p>每天汇总 AI 圈最热的事：GitHub 热门仓库、Hacker News 热帖、Hugging Face 趋势模型。每条附一句中文解读与原始链接。</p>
    <div class="footer-links">
      <a href="https://github.com/trending" target="_blank" rel="noopener">GitHub Trending</a>
      <a href="https://news.ycombinator.com/" target="_blank" rel="noopener">Hacker News</a>
      <a href="https://huggingface.co/models?sort=trending" target="_blank" rel="noopener">Hugging Face</a>
      <button type="button" data-about>关于数据与排名</button>
    </div>
    <div class="footer-fine">数据来自公开页面与 API；中文说明由机器翻译与规则整理生成，仅作导读，请以原文为准。每日 08:00（北京时间）更新。</div>
  </footer>

  ${modalMarkup()}

  <script id="bootstrap" type="application/json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
  <script>window.__DAYS__=${JSON.stringify(daysIndex.days || []).replace(/</g, '\\u003c')};window.__SITE__=${JSON.stringify({ name: SITE_NAME, url: SITE_URL }).replace(/</g, '\\u003c')};</script>
  <script src="assets/app.js" defer></script>
  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
</body>
</html>`;
}

function itemHtml(item, data) {
  const source = SOURCE_META[item.source];
  const title = `${item.title} · AI 热榜`;
  const description = item.what || item.summary;
  const pathName = `/i/${item.slug}.html`;
  const discuss =
    item.discussUrl && item.discussUrl !== item.url
      ? `<a class="btn" href="${escapeHtml(item.discussUrl)}" target="_blank" rel="noopener">HN 讨论</a>`
      : '';
  const tags = (item.tags || [])
    .map(
      (tag) =>
        `<a class="tag" href="../index.html?tag=${encodeURIComponent(tag)}">${escapeHtml(tag)}</a>`,
    )
    .join('');
  const metrics = (item.metrics || [])
    .map(
      (metric) =>
        `<span class="metric">${escapeHtml(metric.label)} <strong>${escapeHtml(metric.value)}</strong></span>`,
    )
    .join('');
  const what = item.what || item.summary;
  const principle = item.principle
    ? `<div class="item-section item-principle${item.principle === '原文未说明' ? ' is-muted' : ''}">
        <span class="item-label">原理</span>
        <p>${escapeHtml(item.principle)}</p>
      </div>`
    : '';
  const whyHot = item.why_hot
    ? `<p class="item-section item-why"><span class="item-label">为什么火</span>${escapeHtml(item.why_hot)}</p>`
    : '';
  const receptionEmpty =
    !item.reception || item.reception === '暂无公开评价' || !item.reception_source;
  const reception = item.reception
    ? `<div class="item-section item-reception${receptionEmpty ? ' is-empty' : ''}">
        <span class="item-label">圈内评价</span>
        <span>${escapeHtml(item.reception)}</span>
        ${
          !receptionEmpty
            ? `<a href="${escapeHtml(item.reception_source)}" target="_blank" rel="noopener">来源 ↗</a>`
            : ''
        }
      </div>`
    : '';
  const sharePayload = JSON.stringify({
    title: `${item.title} · AI 热榜`,
    text: what,
    url: absolute(pathName),
  }).replace(/</g, '\\u003c');

  return `${commonHead({ title, description, image: `/og/${item.slug}.png`, url: pathName, type: 'article' })}
<body class="item-page">
  <div class="shell">
    <header class="topbar">
      ${brandMarkup('../index.html')}
      <a class="back-link" href="../index.html">← 返回热榜</a>
    </header>

    <main class="item-main">
      <article class="item-card" style="--source-color:${source.color}">
        <div class="item-meta">
          <span class="source-pill">${escapeHtml(source.name)}</span>
          ${tags}
        </div>
        <div class="item-rank">#${item.rank}</div>
        <h1 class="item-title">${escapeHtml(item.title)}</h1>
        <div class="item-metrics">${metrics}</div>
        <p class="item-section item-what"><span class="item-label">是什么</span>${escapeHtml(what)}</p>
        ${principle}
        ${whyHot}
        ${reception}
        <div class="item-actions">
          <a class="btn primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(source.action)} ↗</a>
          ${discuss}
          <button class="btn" type="button" id="copyItemLink">复制分享链接</button>
        </div>
        <div class="item-footnote">
          收录于 ${escapeHtml(data.date)} · ${escapeHtml(data.weekday)}，数据来自 ${escapeHtml(source.name)}。四段中文说明基于当日抓取材料生成，仅作导读，请以原文为准。
        </div>
      </article>

      <div class="item-nav">
        <a href="../index.html">← 浏览完整 AI 热榜</a>
        <a href="../index.html?src=${item.source}">查看 ${escapeHtml(source.short)} 榜单</a>
      </div>
    </main>

    <footer class="site-footer">
      <div class="footer-brand"><span class="brand-mark">AI</span>AI 热榜</div>
      <p>每天汇总 AI 圈最热的事，附一句中文解读与原始链接。</p>
      <div class="footer-fine">每日 08:00（北京时间）更新 · 数据来自 GitHub / Hacker News / Hugging Face</div>
    </footer>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>
  <script>
    (function () {
      var payload = ${sharePayload};
      var button = document.getElementById('copyItemLink');
      var toast = document.getElementById('toast');
      function show(text) {
        toast.textContent = text;
        toast.classList.add('show');
        setTimeout(function () { toast.classList.remove('show'); }, 2200);
      }
      button.addEventListener('click', async function () {
        if (navigator.share) {
          try { await navigator.share(payload); return; } catch (error) { if (error && error.name === 'AbortError') return; }
        }
        try {
          await navigator.clipboard.writeText(payload.url);
          show('链接已复制');
        } catch (error) {
          show('请手动复制地址栏链接');
        }
      });
    })();
  </script>
</body>
</html>`;
}

/* ----------------------------- OG images ----------------------------- */

function truncateHanText(text, max) {
  const chars = [...String(text || '')];
  let han = 0;
  let out = '';
  for (const char of chars) {
    if (/\p{Script=Han}/u.test(char)) han += 1;
    if (han > max) return `${out}…`;
    out += char;
  }
  return out;
}

function deltaOgText(item) {
  if (item.status === 'new') return 'NEW';
  if (item.status === 'up') return `↑${item.delta}`;
  if (item.status === 'down') return `↓${Math.abs(item.delta)}`;
  return '—';
}

function wrapSvgText(text, maxWidth, fontSize, maxLines) {
  const tokens = String(text).match(/[A-Za-z0-9][A-Za-z0-9_.+\-/#@]*|\s+|[\s\S]/g) || [];
  const widthOf = (char) => {
    if (/[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/.test(char)) return fontSize;
    if (/[MW@%]/.test(char)) return fontSize * 0.82;
    if (/[il.,'!|:;]/.test(char)) return fontSize * 0.28;
    if (/[A-Z]/.test(char)) return fontSize * 0.66;
    return fontSize * 0.55;
  };
  const widthOfToken = (token) => [...token].reduce((sum, char) => sum + widthOf(char), 0);
  const lines = [];
  let index = 0;
  let truncated = false;

  while (index < tokens.length) {
    let line = '';
    while (index < tokens.length) {
      const test = line + tokens[index];
      if (line && widthOfToken(test) > maxWidth) break;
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
    while (last.length > 1 && widthOfToken(`${last}…`) > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last}…`;
  }
  return lines;
}

function ogBase({ accent, dateLabel, watermark }) {
  return `<defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#0a1020"/>
        <stop offset="55%" stop-color="#0b1428"/>
        <stop offset="100%" stop-color="#070b14"/>
      </linearGradient>
      <radialGradient id="glow" cx="82%" cy="12%" r="62%">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.32"/>
        <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="glow2" cx="8%" cy="96%" r="48%">
        <stop offset="0%" stop-color="#22d3ee" stop-opacity="0.14"/>
        <stop offset="100%" stop-color="#22d3ee" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="mark" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#8b5cf6"/>
        <stop offset="55%" stop-color="#4f8dff"/>
        <stop offset="100%" stop-color="#22d3ee"/>
      </linearGradient>
      <pattern id="grid" width="64" height="64" patternUnits="userSpaceOnUse">
        <path d="M 64 0 L 0 0 0 64" fill="none" stroke="#94a3b8" stroke-opacity="0.06" stroke-width="1"/>
      </pattern>
    </defs>
    <rect width="1200" height="630" fill="url(#bg)"/>
    <rect width="1200" height="630" fill="url(#grid)"/>
    <rect width="1200" height="630" fill="url(#glow)"/>
    <rect width="1200" height="630" fill="url(#glow2)"/>
    <rect x="0" y="0" width="6" height="630" fill="${accent}" opacity="0.75"/>
    <g opacity="0.055" fill="#ffffff" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-weight="800" text-anchor="end">
      ${watermark || ''}
    </g>
    <rect x="64" y="60" width="56" height="56" rx="16" fill="url(#mark)"/>
    <text x="92" y="98" text-anchor="middle" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="22" font-weight="800" fill="#ffffff">AI</text>
    <text x="136" y="84" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="26" font-weight="800" fill="#f2f5ff">AI 热榜</text>
    <text x="136" y="108" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="13" font-weight="600" letter-spacing="2" fill="#6c7a94">DAILY AI PULSE</text>
    <text x="1136" y="86" text-anchor="end" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="22" font-weight="500" fill="#8b98b2">${escapeXml(dateLabel)}</text>
    <line x1="64" y1="150" x2="1136" y2="150" stroke="#94a3b8" stroke-opacity="0.16"/>`;
}

function itemOgSvg(item, data) {
  const source = SOURCE_META[item.source];
  const accent = source.color;
  const pillText = `${source.name} · 第 ${item.rank} 名 · ${deltaOgText(item)} · ${data.weekday}`;
  const pillWidth = [...pillText].reduce(
    (sum, char) => sum + (/[\u2e80-\u9fff]/.test(char) ? 22 : 12),
    34,
  );
  const titleLines = wrapSvgText(item.title, 1000, 56, 2);
  const principleText = truncateHanText(item.principle || item.what || item.summary, 40);
  const summaryLines = wrapSvgText(principleText, 1030, 27, 3);
  const titleSvg = titleLines
    .map(
      (line, index) =>
        `<text x="64" y="${272 + index * 72}" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="56" font-weight="800" fill="#ffffff">${escapeXml(line)}</text>`,
    )
    .join('');
  const summarySvg = summaryLines
    .map(
      (line, index) =>
        `<text x="64" y="${452 + index * 40}" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="27" font-weight="400" fill="#a9b4c9">${escapeXml(line)}</text>`,
    )
    .join('');
  const metrics = item.metrics
    .slice(0, 3)
    .map((metric) => `${metric.label} ${metric.value}`)
    .join('   ·   ');
  const domain = (SITE_URL || 'AI 热榜').replace(/^https?:\/\//, '').replace(/\/+$/, '');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    ${ogBase({
      accent,
      dateLabel: `${monthDay(data.date)} · ${data.weekday}`,
      watermark: `<text x="1160" y="330" font-size="300">${String(item.rank).padStart(2, '0')}</text>`,
    })}
    <rect x="64" y="184" width="${pillWidth}" height="44" rx="12" fill="${accent}" fill-opacity="0.12" stroke="${accent}" stroke-opacity="0.35"/>
    <text x="${64 + pillWidth / 2}" y="213" text-anchor="middle" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="20" font-weight="700" fill="${accent}">${escapeXml(pillText)}</text>
    ${titleSvg}
    <text x="64" y="420" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="18" font-weight="700" letter-spacing="1.5" fill="#6c7a94">原理</text>
    ${summarySvg}
    <line x1="64" y1="548" x2="1136" y2="548" stroke="#94a3b8" stroke-opacity="0.14"/>
    <text x="64" y="590" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="20" font-weight="600" fill="#8b98b2">${escapeXml(metrics)}</text>
    <text x="1136" y="590" text-anchor="end" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="20" font-weight="600" fill="${accent}">${escapeXml(domain)}</text>
  </svg>`;
}

function homeOgSvg(data) {
  const top = data.sources
    .map((source) => source.items[0])
    .filter(Boolean)
    .slice(0, 3);
  const rows = top
    .map((item, index) => {
      const source = SOURCE_META[item.source];
      const title = [...item.title].length > 30 ? `${[...item.title].slice(0, 29).join('')}…` : item.title;
      return `<g>
        <rect x="64" y="${342 + index * 66}" width="4" height="34" rx="2" fill="${source.color}" opacity="0.85"/>
        <text x="84" y="${369 + index * 66}" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="20" font-weight="700" fill="${source.color}">${escapeXml(source.short)}</text>
        <text x="220" y="${369 + index * 66}" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="25" font-weight="600" fill="#dbe4f7">${escapeXml(title)}</text>
      </g>`;
    })
    .join('');
  const domain = (SITE_URL || 'AI 热榜').replace(/^https?:\/\//, '').replace(/\/+$/, '');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    ${ogBase({
      accent: '#7c8bff',
      dateLabel: `${monthDay(data.date)} · ${data.weekday}`,
      watermark: `<text x="1170" y="470" font-size="360">AI</text>`,
    })}
    <text x="64" y="266" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="64" font-weight="800" fill="#ffffff">今天，AI 圈在聊什么？</text>
    <text x="64" y="312" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="23" font-weight="400" fill="#9aa8c2">GitHub · Hacker News · Hugging Face 三源精选 · ${data.stats?.total ?? 0} 条热事</text>
    ${rows}
    <line x1="64" y1="566" x2="1136" y2="566" stroke="#94a3b8" stroke-opacity="0.14"/>
    <text x="64" y="604" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="19" font-weight="600" fill="#8b98b2">每天 08:00 更新 · 附中文解读与排名变化</text>
    <text x="1136" y="604" text-anchor="end" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="19" font-weight="600" fill="#7c8bff">${escapeXml(domain)}</text>
  </svg>`;
}

/* ----------------------------- build ----------------------------- */

function copyData() {
  const target = path.join(DIST, 'data');
  fs.mkdirSync(path.join(target, 'daily'), { recursive: true });
  fs.copyFileSync(path.join(DATA_DIR, 'latest.json'), path.join(target, 'latest.json'));
  writeJson(path.join(target, 'days.json'), daysIndex);
  for (const day of (daysIndex.days || []).slice(0, 10)) {
    const source = path.join(DAILY_DIR, `${day.date}.json`);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(target, 'daily', `${day.date}.json`));
  }
}

function writeIcons() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#8b5cf6"/><stop offset="52%" stop-color="#4f8dff"/><stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient></defs>
    <rect width="512" height="512" rx="118" fill="url(#g)"/>
    <text x="256" y="330" text-anchor="middle" font-family="Noto Sans CJK SC, Noto Sans SC, sans-serif" font-size="200" font-weight="800" fill="#ffffff">AI</text>
  </svg>`;
  fs.writeFileSync(path.join(DIST, 'assets', 'favicon.svg'), svg);
  return Promise.all([
    sharp(Buffer.from(svg)).resize(512).png().toFile(path.join(DIST, 'assets', 'icon-512.png')),
    sharp(Buffer.from(svg)).resize(192).png().toFile(path.join(DIST, 'assets', 'icon-192.png')),
    sharp(Buffer.from(svg)).resize(180).png().toFile(path.join(DIST, 'assets', 'apple-touch-icon.png')),
  ]);
}

async function build() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(DIST, 'i'), { recursive: true });
  fs.mkdirSync(path.join(DIST, 'og'), { recursive: true });

  fs.copyFileSync(path.join(SITE_DIR, 'style.css'), path.join(DIST, 'assets', 'style.css'));
  fs.copyFileSync(path.join(SITE_DIR, 'app.js'), path.join(DIST, 'assets', 'app.js'));

  fs.writeFileSync(path.join(DIST, 'index.html'), indexHtml());

  const items = allItems(latest);
  for (const item of items) {
    fs.writeFileSync(path.join(DIST, 'i', `${item.slug}.html`), itemHtml(item, latest));
  }

  await Promise.all([
    sharp(Buffer.from(homeOgSvg(latest))).png().toFile(path.join(DIST, 'og', 'home.png')),
    ...items.map((item) =>
      sharp(Buffer.from(itemOgSvg(item, latest))).png().toFile(path.join(DIST, 'og', `${item.slug}.png`)),
    ),
    writeIcons(),
  ]);

  writeJson(path.join(DIST, 'manifest.webmanifest'), {
    name: 'AI 热榜 · 每日 AI 热点',
    short_name: 'AI 热榜',
    description: '每天汇总 GitHub、Hacker News、Hugging Face 的 AI 热门内容',
    start_url: './',
    display: 'standalone',
    background_color: '#060911',
    theme_color: '#060911',
    lang: 'zh-CN',
    icons: [
      { src: 'assets/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'assets/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    ],
  });

  copyData();

  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(DIST);
  const size = files.reduce((sum, file) => sum + fs.statSync(file).size, 0);
  console.log(
    `[ai-hot] built dist: ${files.length} files, ${(size / 1024 / 1024).toFixed(2)} MB, site=${SITE_URL || '(relative)'}`,
  );
}

build().catch((error) => {
  console.error('[ai-hot] build failed:', error);
  process.exit(1);
});
