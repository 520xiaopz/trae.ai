import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyAgent, fetch } from 'undici';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const DAILY_DIR = path.join(DATA_DIR, 'daily');
export const CACHE_DIR = path.join(DATA_DIR, '.cache');
export const TZ = 'Asia/Shanghai';

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;

const DEFAULT_HEADERS = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36',
  'accept-language': 'en-US,en;q=0.9',
};

export async function fetchText(url, options = {}, attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeout ?? 30000);
      const res = await fetch(url, {
        ...options,
        dispatcher,
        signal: controller.signal,
        headers: { ...DEFAULT_HEADERS, ...(options.headers || {}) },
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.text();
    } catch (error) {
      lastError = error;
      await sleep(800 * (i + 1));
    }
  }
  throw new Error(`fetch failed: ${url} (${lastError?.message})`);
}

export async function fetchJson(url, options = {}, attempts = 3) {
  const text = await fetchText(url, options, attempts);
  return JSON.parse(text);
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function cleanText(value = '') {
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(text, max) {
  if (!text) return '';
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
}

export function formatNumber(value) {
  const n = Number(value) || 0;
  return n.toLocaleString('en-US');
}

export function compactNumber(value) {
  const n = Number(value) || 0;
  if (n >= 100000000) return `${(n / 100000000).toFixed(1).replace(/\.0$/, '')}亿`;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(n);
}

export function dateInTz(date = new Date(), timeZone = TZ) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function timeLabelInTz(date = new Date(), timeZone = TZ) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(date));
  const pick = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${Number(pick('month'))}月${Number(pick('day'))}日 ${pick('hour')}:${pick('minute')}`;
}

export function weekdayInTz(dateString) {
  const d = new Date(`${dateString}T12:00:00+08:00`);
  return new Intl.DateTimeFormat('zh-CN', { timeZone: TZ, weekday: 'long' }).format(d);
}

export function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 70);
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

const TRANSLATION_CACHE = path.join(CACHE_DIR, 'translations.json');

function loadTranslationCache() {
  return readJson(TRANSLATION_CACHE, {});
}

function saveTranslationCache(cache) {
  writeJson(TRANSLATION_CACHE, cache);
}

const TRANSLATION_FIXES = [
  [/客服代表/g, '智能体'],
  [/多玩家/g, '多人'],
  [/代理交易/g, '智能体交易'],
  [/代理工具/g, '智能体工具'],
  [/代理技能/g, '智能体技能'],
  [/AI代理/g, 'AI 智能体'],
  [/代理(?=金融|研究|框架|系统|平台)/g, '智能体'],
  [/人工智能/g, 'AI'],
  [/大型科技公司/g, '大厂'],
  [/开放款/g, '开放模型'],
];

export function polishTranslation(text = '') {
  let out = text;
  for (const [pattern, replacement] of TRANSLATION_FIXES) out = out.replace(pattern, replacement);
  out = out
    .replace(/([\u4e00-\u9fa5])([A-Za-z0-9])/g, '$1 $2')
    .replace(/([A-Za-z0-9])([\u4e00-\u9fa5])/g, '$1 $2');
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Translate English text to Chinese with MyMemory (free, no key).
 * Results are cached on disk so daily rebuilds stay stable and quota-friendly.
 */
export async function translate(text, cache = null) {
  const source = cleanText(text);
  if (!source) return '';
  const store = cache || loadTranslationCache();
  if (store[source]) return polishTranslation(store[source]);

  const url =
    'https://api.mymemory.translated.net/get?q=' +
    encodeURIComponent(truncate(source, 460)) +
    '&langpair=en|zh-CN&mt=1';

  try {
    const data = await fetchJson(url, { timeout: 15000 }, 2);
    const translated = polishTranslation(data?.responseData?.translatedText || '');
    const invalid =
      !translated ||
      /MYMEMORY WARNING|INVALID SOURCE LANGUAGE|QUERY LENGTH LIMIT/i.test(translated) ||
      /^[a-zA-Z0-9\s.,'"!?():;\-]+$/.test(translated);
    if (!invalid) {
      store[source] = translated;
      if (!cache) saveTranslationCache(store);
      return translated;
    }
  } catch {
    // Keep the site alive with the original English text as fallback.
  }
  return '';
}

export async function translateAll(texts, { concurrency = 3, delay = 500 } = {}) {
  const unique = [...new Set(texts.map(cleanText).filter(Boolean))];
  const cache = loadTranslationCache();
  const result = new Map();
  let index = 0;

  async function worker() {
    while (index < unique.length) {
      const current = unique[index];
      index += 1;
      result.set(current, await translate(current, cache));
      await sleep(delay);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, worker));
  saveTranslationCache(cache);
  return result;
}
