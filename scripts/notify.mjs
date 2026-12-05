import fs from 'node:fs';
import process from 'node:process';

const SITE_URL = (process.env.SITE_URL || 'https://520xiaopz.github.io/trae.ai').replace(/\/+$/, '');
const API_KEY = process.env.RESEND_API_KEY || '';
const TO = process.env.NOTIFY_EMAIL || 'pdh52013@outlook.com';
const FROM = process.env.NOTIFY_FROM || 'AI热榜 <onboarding@resend.dev>';

if (!API_KEY) {
  console.log('[notify] RESEND_API_KEY is not set; skipped.');
  process.exit(0);
}

function todayInShanghai() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function monthDay(date) {
  const [, month, day] = date.split('-').map(Number);
  return `${month}月${day}日`;
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

function deltaBadge(item) {
  if (item.status === 'new') {
    return '<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;background:#dcfce7;color:#15803d;font-size:10px;font-weight:700;vertical-align:middle;">NEW</span>';
  }
  if (item.status === 'up' && item.delta) {
    return `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;background:#fee2e2;color:#b91c1c;font-size:10px;font-weight:700;vertical-align:middle;">↑${item.delta}</span>`;
  }
  if (item.status === 'down' && item.delta) {
    return `<span style="display:inline-block;margin-left:6px;padding:1px 6px;border-radius:999px;background:#e0f2fe;color:#0369a1;font-size:10px;font-weight:700;vertical-align:middle;">↓${item.delta}</span>`;
  }
  return '';
}

function deltaText(item) {
  if (item.status === 'new') return ' NEW';
  if (item.status === 'up' && item.delta) return ` ↑${item.delta}`;
  if (item.status === 'down' && item.delta) return ` ↓${item.delta}`;
  return '';
}

function sourceSection(source) {
  const items = (source.items || []).slice(0, 3);
  if (!items.length) return '';
  const color = /^#[0-9a-f]{3,8}$/i.test(source.color || '') ? source.color : '#2563eb';
  const rows = items.map((item) => {
    const what = item.what || item.summary || '';
    const principle = item.principle
      ? `<div style="font-size:13px;color:#334155;line-height:1.65;margin-top:5px;padding:7px 9px;border-left:3px solid ${color};background:#f6f8fc;"><strong style="color:${color};">原理</strong> ${escapeHtml(item.principle)}</div>`
      : '';
    const whyHot = item.why_hot
      ? `<div style="font-size:12px;color:#64748b;margin-top:4px;"><strong style="color:#64748b;">为什么火</strong> ${escapeHtml(item.why_hot)}</div>`
      : '';
    const reception =
      item.reception && item.reception !== '暂无公开评价'
        ? `<div style="font-size:12px;color:#64748b;margin-top:4px;"><strong style="color:#64748b;">圈内评价</strong> ${escapeHtml(item.reception)}${item.reception_source ? ` <a href="${escapeHtml(item.reception_source)}" style="color:${color};text-decoration:none;">来源 ↗</a>` : ''}</div>`
        : `<div style="font-size:11px;color:#9aa4b5;margin-top:4px;">暂无公开评价</div>`;
    return `
    <div style="padding:12px 0;border-bottom:1px solid #eef1f6;">
      <div style="font-size:15px;font-weight:600;line-height:1.45;color:#111827;">
        <span style="color:#9aa4b5;font-size:12px;margin-right:6px;">#${item.rank}</span>
        <a href="${escapeHtml(item.url)}" style="color:#111827;text-decoration:none;">${escapeHtml(item.title)}</a>${deltaBadge(item)}
      </div>
      <div style="font-size:13px;color:#5b6577;line-height:1.65;margin-top:4px;"><strong style="color:#94a3b8;">是什么</strong> ${escapeHtml(what)}</div>
      ${principle}
      ${whyHot}
      ${reception}
      <div style="font-size:12px;margin-top:5px;">
        <a href="${SITE_URL}/i/${encodeURIComponent(item.slug)}.html" style="color:#2563eb;text-decoration:none;">站内解读 →</a>
      </div>
    </div>`;
  }).join('');
  return `
    <div style="margin-top:22px;">
      <div style="font-size:12px;font-weight:700;letter-spacing:1.2px;color:${color};text-transform:uppercase;">${escapeHtml(source.name)}</div>
      <div style="border-top:1px solid #eef1f6;margin-top:8px;">${rows}</div>
    </div>`;
}

function buildText(data) {
  const lines = [`${monthDay(data.date)} AI 热榜 · 今日 ${data.stats.total} 条（新增 ${data.stats.newCount}）`, ''];
  for (const source of data.sources || []) {
    lines.push(source.name);
    for (const item of (source.items || []).slice(0, 3)) {
      lines.push(`#${item.rank} ${item.title}${deltaText(item)}`);
      lines.push(`是什么：${item.what || item.summary || ''}`);
      if (item.principle) lines.push(`原理：${item.principle}`);
      if (item.why_hot) lines.push(`为什么火：${item.why_hot}`);
      if (item.reception && item.reception !== '暂无公开评价') {
        lines.push(`圈内评价：${item.reception}${item.reception_source ? ` ${item.reception_source}` : ''}`);
      }
      lines.push(item.url);
      lines.push('');
    }
  }
  lines.push(`查看全部：${SITE_URL}`);
  lines.push('数据来自 GitHub Trending、Hacker News、Hugging Face。');
  return lines.join('\n');
}

function buildHtml(data) {
  const dateLabel = monthDay(data.date);
  const sections = (data.sources || []).map(sourceSection).join('');
  return `<!doctype html>
<html lang="zh-CN">
<body style="margin:0;padding:0;background:#eef2f8;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef2f8;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
        <tr>
          <td style="background:#0b1020;padding:28px 28px 24px;color:#ffffff;">
            <div style="font-size:11px;letter-spacing:2.4px;color:#8ea0ff;font-weight:700;">AI HOT · DAILY</div>
            <div style="font-size:26px;font-weight:700;line-height:1.3;margin-top:8px;">${dateLabel} AI 热榜</div>
            <div style="font-size:13px;color:#aab4d4;margin-top:7px;">今日 ${data.stats.total} 条 · 新增 ${data.stats.newCount} · 更新于 ${escapeHtml(data.generatedLabel || '')}</div>
          </td>
        </tr>
        <tr><td style="padding:4px 28px 0;">${sections}</td></tr>
        <tr>
          <td style="padding:24px 28px 28px;" align="center">
            <a href="${SITE_URL}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:12px 24px;border-radius:999px;font-weight:600;font-size:14px;">查看全部 ${data.stats.total} 条 →</a>
          </td>
        </tr>
        <tr>
          <td style="padding:0 28px 28px;color:#8a94a6;font-size:12px;line-height:1.7;">
            数据来自 GitHub Trending、Hacker News、Hugging Face。中文说明由机器翻译与规则整理生成，仅作导读，请以原文为准。<br>
            <a href="${SITE_URL}" style="color:#2563eb;text-decoration:none;">${SITE_URL.replace(/^https?:\/\//, '')}</a> · 每天 08:00 自动发送
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function readLatest() {
  const file = process.env.NOTIFY_DATA_FILE || 'data/latest.json';
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`[notify] could not read ${file}: ${error.message}`);
    return null;
  }
}

const data = readLatest();
if (!data) process.exit(0);
if (data.date !== todayInShanghai()) {
  console.error(`[notify] data is stale (${data.date}); email skipped.`);
  process.exit(0);
}

const payload = {
  from: FROM,
  to: [TO],
  subject: `${monthDay(data.date)} AI 热榜 · 今日 ${data.stats.total} 条`,
  html: buildHtml(data),
  text: buildText(data),
};

if (process.env.DRY_RUN === '1') {
  console.log(`[notify] dry run: ${payload.subject} · html=${payload.html.length} chars · text=${payload.text.length} chars`);
  process.exit(0);
}

try {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.text();
  if (!response.ok) {
    console.error(`[notify] Resend error ${response.status}: ${body}`);
    process.exit(0);
  }
  console.log(`[notify] email sent: ${body}`);
} catch (error) {
  console.error(`[notify] email failed: ${error.message}`);
}
