import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fetch, ProxyAgent } from 'undici';
import { ROOT, DATA_DIR, DAILY_DIR, readJson, writeJson, sleep, truncate } from './lib.mjs';

const PROMPT = fs.readFileSync(path.join(ROOT, 'prompts', 'generate.md'), 'utf8');
const PROMPT_HASH = crypto.createHash('sha1').update(PROMPT).digest('hex').slice(0, 8);
const CACHE_FILE = path.join(DATA_DIR, '.cache', 'generations.json');
const RAW_DIR = path.join(ROOT, 'raw');
const RULES_VERSION = '2026-12-06.1';

const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || '';
const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;

const BANNED = /强大|领先|优秀|惊艳|值得关注|性能优异/;
const TECH = /MoE|Transformer|RAG|LoRA|RLHF|DPO|diffusion|quantiz|distill|attention|benchmark|context|MCP|agent|embedding|fine-?tun|token|GPU|CUDA|PPO|SFT|KV|FP8|FP4|GGUF|AWQ|GPTQ|Markdown|prompt|skill|coding|LLM|API|CLI|JSON|Python|Rust|Shell|PKI|SSH|多模态|混合专家|注意力|扩散|量化|蒸馏|检索增强|强化学习|微调|对齐|推理|训练|架构|算法|向量|上下文|基准|评测|稀疏|专家|解码|采样|编译|缓存|扩散策略|奖励模型|智能体|技能|模型卡|权重|数据集|提示词|工作流|编排|矩阵乘法|密码学|漏洞|越狱|提示注入|安全对齐|汇编|计费|账单|预算|告警|营收|融资|参数|激活|留存|复现|实验|论文|攻击|生成式|科技股|知识债务|红队|沙箱|权限|密钥|凭证|插件|清单/i;

const PROVIDER = (process.env.LLM_PROVIDER || '').toLowerCase();
const OPENAI_KEY = process.env.OPENAI_API_KEY || '';
const DEEPSEEK_KEY = process.env.DEEPSEEK_API_KEY || '';
const POLLINATIONS_URL = process.env.POLLINATIONS_URL || 'https://text.pollinations.ai/openai';
const POLLINATIONS_MODEL = process.env.POLLINATIONS_MODEL || 'openai';
const BATCH_SIZE = Math.max(1, Number(process.env.GEN_BATCH_SIZE || 3));
const IS_POLLINATIONS = !OPENAI_KEY && !DEEPSEEK_KEY && PROVIDER !== 'openai' && PROVIDER !== 'deepseek';
const DELAY_MS = Number(
  process.env.GEN_DELAY_MS || (IS_POLLINATIONS ? 46000 : 1500),
);
const MAX_RETRIES = Number(process.env.GEN_MAX_RETRIES || 3);

const cache = readJson(CACHE_FILE, {});
let lastRequestAt = 0;

async function pace() {
  const wait = DELAY_MS - (Date.now() - lastRequestAt);
  if (wait > 0) await sleep(wait);
}

function countHan(text = '') {
  return (String(text).match(/\p{Script=Han}/gu) || []).length;
}

function clean(value = '') {
  return String(value).replace(/\s+/g, ' ').trim();
}

function canonicalUrl(value = '') {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

function hash(value) {
  return crypto.createHash('sha1').update(value).digest('hex').slice(0, 12);
}

function evidenceUrlsFrom(item) {
  const urls = new Set();
  const add = (url) => {
    const canonical = canonicalUrl(url);
    if (canonical) urls.add(canonical);
  };
  for (const list of [item.evidence?.comments, item.evidence?.discussions, item.evidence?.cross_comments]) {
    for (const entry of list || []) add(entry.url);
  }
  return urls;
}

function truncateHan(text, max) {
  const chars = [...String(text || '')];
  let han = 0;
  let out = '';
  for (const char of chars) {
    if (/\p{Script=Han}/u.test(char)) han += 1;
    if (han > max) break;
    out += char;
  }
  return out.trim();
}

function fallbackWhat(item) {
  const source = item.summary || item.title || 'AI 热点';
  const first = source.split(/[。；;]/)[0];
  return truncateHan(first, 15) || truncateHan(item.title, 15) || 'AI 热点';
}

function fallbackWhyHot(item) {
  const metric = (item.metrics || [])[0];
  if (metric) return truncateHan(`${metric.label} ${metric.value}`, 15);
  return '登上今日趋势榜';
}

function fallbackReception() {
  return { reception: '暂无公开评价', reception_source: null, stance: '无' };
}

function normalizeResult(raw, item, evidenceUrls) {
  const errors = [];
  const what = clean(raw?.what);
  const principle = clean(raw?.principle);
  const whyHot = clean(raw?.why_hot);
  let reception = clean(raw?.reception);
  let receptionSource = clean(raw?.reception_source) || null;
  const stance = clean(raw?.stance);
  const stancePrefix = reception.match(/^(看好|质疑|观望)[：:]/)?.[1] || '';

  if (!what) errors.push('what_missing');
  else if (countHan(what) > 15) errors.push('what_too_long');

  if (!principle) errors.push('principle_missing');
  else if (countHan(principle) > 45) errors.push('principle_too_long');
  else if (BANNED.test(principle)) errors.push('principle_banned');
  else if (principle !== '原文未说明' && !TECH.test(principle)) errors.push('principle_no_tech');

  if (!whyHot) errors.push('why_hot_missing');
  else if (countHan(whyHot) > 15) errors.push('why_hot_too_long');

  if (!reception) errors.push('reception_missing');
  else if (countHan(reception) > 20) errors.push('reception_too_long');
  else if (reception !== '暂无公开评价') {
    if (!/^(看好|质疑|观望)[：:]/.test(reception)) errors.push('reception_no_stance');
    if (!receptionSource) errors.push('reception_no_source');
    else if (!evidenceUrls.has(canonicalUrl(receptionSource))) errors.push('reception_source_not_in_evidence');
  } else {
    receptionSource = null;
  }

  let tags = Array.isArray(raw?.tags)
    ? raw.tags.map((tag) => clean(tag)).filter(Boolean).slice(0, 4)
    : [];
  if (tags.length < 2) {
    const sourceTags = Array.isArray(item.tags)
      ? item.tags
      : Array.isArray(item.evidence?.tags)
        ? item.evidence.tags
        : [];
    const existing = sourceTags.map(clean).filter(Boolean);
    tags = [...new Set([...tags, ...existing])].slice(0, 4);
  }
  if (!tags.length) tags = ['AI'];

  const charCount = countHan(what) + countHan(principle) + countHan(whyHot) + countHan(reception);
  return {
    what,
    principle,
    why_hot: whyHot,
    reception,
    reception_source: receptionSource,
    stance: stance || stancePrefix || (reception === '暂无公开评价' ? '无' : ''),
    tags,
    char_count: charCount,
    errors,
  };
}

function applyFallbacks(result, item) {
  const flags = [];
  let { what, principle, why_hot: whyHot, reception, reception_source: receptionSource, stance, tags } = result;

  if (!what || countHan(what) > 15) {
    what = fallbackWhat(item);
    flags.push('what_fallback');
  }
  if (!principle || countHan(principle) > 45 || BANNED.test(principle) || (principle !== '原文未说明' && !TECH.test(principle))) {
    principle = '原文未说明';
    flags.push('principle_fallback');
  }
  if (!whyHot || countHan(whyHot) > 15) {
    whyHot = fallbackWhyHot(item);
    flags.push('why_hot_fallback');
  }
  if (!reception || countHan(reception) > 20 || (reception !== '暂无公开评价' && !receptionSource)) {
    const fallback = fallbackReception();
    reception = fallback.reception;
    receptionSource = fallback.reception_source;
    stance = fallback.stance;
    flags.push('reception_fallback');
  }
  if (!Array.isArray(tags) || tags.length < 2) {
    tags = Array.isArray(item.tags) && item.tags.length ? item.tags.slice(0, 4) : ['AI'];
    flags.push('tags_fallback');
  }

  // Keep the total under the hard cap; trim why_hot first, then reception.
  let charCount = countHan(what) + countHan(principle) + countHan(whyHot) + countHan(reception);
  if (charCount > 100) {
    whyHot = '';
    flags.push('trimmed_why_hot');
    charCount = countHan(what) + countHan(principle) + countHan(reception);
  }
  if (charCount > 100) {
    const room = Math.max(0, 100 - countHan(what) - countHan(principle));
    reception = truncateHan(reception, room);
    flags.push('trimmed_reception');
    charCount = countHan(what) + countHan(principle) + countHan(whyHot) + countHan(reception);
  }

  return {
    what,
    principle,
    why_hot: whyHot || null,
    reception,
    reception_source: receptionSource || null,
    stance: stance || (reception === '暂无公开评价' ? '无' : ''),
    tags,
    char_count: charCount,
    quality_flags: flags,
  };
}

function buildEvidence(item, rawItem, crossComments, crossMaterial) {
  const evidence = {
    description: item.descriptionEn || item.summary || null,
    readme: rawItem?.readme
      ? truncate(rawItem.readme, 1200)
      : crossMaterial?.readme
        ? truncate(crossMaterial.readme, 1200)
        : null,
    topics: rawItem?.topics || crossMaterial?.topics || null,
    release: rawItem?.release
      ? { tag: rawItem.release.tag, body: truncate(rawItem.release.body || '', 500) }
      : crossMaterial?.release
        ? { tag: crossMaterial.release.tag, body: truncate(crossMaterial.release.body || '', 500) }
        : null,
    modelCard: rawItem?.modelCard
      ? truncate(rawItem.modelCard, 1200)
      : crossMaterial?.modelCard
        ? truncate(crossMaterial.modelCard, 1200)
        : null,
    pipeline_tag: rawItem?.pipeline_tag || null,
    tags: rawItem?.tags || null,
    comments: (rawItem?.comments || []).map((comment) => ({
      text: truncate(comment.text || '', 350),
      url: comment.url,
    })),
    discussions: (rawItem?.discussions || []).map((discussion) => ({
      title: discussion.title,
      excerpt: truncate(discussion.excerpt || '', 350),
      url: discussion.url,
    })),
    cross_comments: (crossComments || []).map((comment) => ({
      text: truncate(comment.text || '', 350),
      url: comment.url,
    })),
  };
  return {
    id: item.id,
    source: item.source,
    title: item.title,
    url: item.url,
    metrics: (item.metrics || []).slice(0, 3),
    evidence,
  };
}

function normalizeName(value = '') {
  return String(value).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '');
}

function buildCrossMaterial(snapshot, raw) {
  const all = (snapshot.sources || []).flatMap((source) => source.items || []);
  const map = new Map();
  for (const item of all) {
    if (item.source !== 'hn') continue;
    const url = canonicalUrl(item.url || '');
    if (!url) continue;
    const counterpart = all.find(
      (other) =>
        other.id !== item.id &&
        other.source !== 'hn' &&
        canonicalUrl(other.url || '') === url,
    );
    if (!counterpart) continue;
    const rawOther = raw.items?.[counterpart.id];
    if (!rawOther?.readme && !rawOther?.modelCard) continue;
    map.set(item.id, {
      readme: rawOther.readme || null,
      modelCard: rawOther.modelCard || null,
      topics: rawOther.topics || null,
      release: rawOther.release || null,
    });
  }
  return map;
}

function buildCrossComments(snapshot, raw) {
  const hnItems = (snapshot.sources || [])
    .flatMap((source) => source.items || [])
    .filter((item) => item.source === 'hn');
  const stories = hnItems.map((item) => {
    const rawItem = raw.items?.[item.id] || {};
    return {
      item,
      title: normalizeName(item.titleEn || item.title || ''),
      url: canonicalUrl(item.url || ''),
      comments: rawItem.comments || null,
    };
  });
  const byId = new Map();
  for (const source of snapshot.sources || []) {
    for (const item of source.items || []) {
      if (item.source === 'hn') continue;
      const itemUrl = canonicalUrl(item.url || '');
      const itemName = normalizeName(item.title || '');
      const match = stories.find((story) => {
        if (!story.comments) return false;
        if (itemUrl && story.url && itemUrl === story.url) return true;
        if (!itemName || itemName.length < 4) return false;
        return story.title.includes(itemName) || itemName.includes(story.title);
      });
      if (match) byId.set(item.id, match.comments);
    }
  }
  return byId;
}

function buildPrincipleEvidence(item, rawItem, crossComments, crossMaterial) {
  return {
    id: item.id,
    source: item.source,
    title: item.title,
    url: item.url,
    metrics: (item.metrics || []).slice(0, 3),
    evidence: {
      description: item.descriptionEn || item.summary || null,
      readme: rawItem?.readme
        ? truncate(rawItem.readme, 1500)
        : crossMaterial?.readme
          ? truncate(crossMaterial.readme, 1500)
          : null,
      topics: rawItem?.topics || crossMaterial?.topics || null,
      release: rawItem?.release
        ? { tag: rawItem.release.tag, body: truncate(rawItem.release.body || '', 600) }
        : crossMaterial?.release
          ? { tag: crossMaterial.release.tag, body: truncate(crossMaterial.release.body || '', 600) }
          : null,
      modelCard: rawItem?.modelCard
        ? truncate(rawItem.modelCard, 1500)
        : crossMaterial?.modelCard
          ? truncate(crossMaterial.modelCard, 1500)
          : null,
      pipeline_tag: rawItem?.pipeline_tag || null,
      tags: rawItem?.tags || null,
      comments: (rawItem?.comments || []).slice(0, 4).map((comment) => ({
        text: truncate(comment.text || '', 400),
        url: comment.url,
      })),
      discussions: (rawItem?.discussions || []).slice(0, 3).map((discussion) => ({
        title: discussion.title,
        excerpt: truncate(discussion.excerpt || '', 400),
        url: discussion.url,
      })),
      cross_comments: (crossComments || []).slice(0, 3).map((comment) => ({
        text: truncate(comment.text || '', 400),
        url: comment.url,
      })),
    },
  };
}

async function repairPrinciplesBatch(candidates) {
  const messages = [
    { role: 'system', content: PROMPT },
    {
      role: 'user',
      content: `以下条目的 principle 被写成「原文未说明」。请在证据中寻找机制或因果链，只重写 principle：
- ≤45 个汉字，写「机制 + 效果」；
- 至少包含 1 个具体技术名词、方法或指标；
- 如果 source 是 hn：不要因为“只是讨论”就写原文未说明；必须从评论提炼因果链或争议焦点（因为什么 → 导致什么），并保留评论中的一个技术名词；
- 如果 source 是 github/hf：先找 readme/modelCard 中的方法、架构或指标；只有在材料确实没有时才写原文未说明；
- 证据中的 readme/modelCard 可能是同一事件在另一来源的材料，优先使用；
- 证据确实没有机制时保留「原文未说明」；
- 禁用词：强大、领先、优秀、惊艳、值得关注、性能优异。
只输出 {"items":[{"id":"...","principle":"..."}]}，不要解释、不要 Markdown。
证据：${JSON.stringify({ items: candidates.map((candidate) => candidate.evidence) })}`,
    },
  ];
  const { content } = await callProvider(messages);
  if (process.env.GEN_DEBUG === '1') console.log('[generate] principle repair raw:', content.slice(0, 3000));
  const parsed = extractJson(content);
  const outputs = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : parsed?.id
        ? [parsed]
        : [];
  const repaired = new Map();
  for (const output of outputs) {
    const candidate = candidates.find((entry) => entry.evidence.id === output?.id);
    if (!candidate) continue;
    const principle = clean(output.principle);
    if (!principle || countHan(principle) > 45) continue;
    if (BANNED.test(principle)) continue;
    if (principle !== '原文未说明' && !TECH.test(principle)) continue;
    repaired.set(output.id, principle);
  }
  return repaired;
}

class RateLimitError extends Error {
  constructor(seconds, message) {
    super(message);
    this.seconds = seconds;
  }
}

class PayloadTooLargeError extends Error {}

function extractJson(text) {
  const trimmed = String(text || '')
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function callProvider(messages, { json = true } = {}) {
  const useOpenAI = PROVIDER === 'openai' || (OPENAI_KEY && PROVIDER !== 'deepseek');
  const useDeepSeek = PROVIDER === 'deepseek' || (!useOpenAI && DEEPSEEK_KEY);
  let url;
  let headers = { 'content-type': 'application/json' };
  let model;
  if (useOpenAI) {
    url = `${(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '')}/chat/completions`;
    headers.authorization = `Bearer ${OPENAI_KEY}`;
    model = process.env.OPENAI_MODEL || 'gpt-4o-mini';
  } else if (useDeepSeek) {
    url = `${(process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '')}/chat/completions`;
    headers.authorization = `Bearer ${DEEPSEEK_KEY}`;
    model = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
  } else {
    url = POLLINATIONS_URL;
    model = POLLINATIONS_MODEL;
  }

  const body = {
    model,
    messages,
    temperature: 0.2,
    max_tokens: 4000,
  };
  if (json && !IS_POLLINATIONS) body.response_format = { type: 'json_object' };

  for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
    try {
      await pace();
      lastRequestAt = Date.now();
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        dispatcher,
        signal: AbortSignal.timeout(180000),
      });
      const text = await response.text();
      if (response.status === 402 || /FREE_LIMIT/i.test(text)) {
        const match = text.match(/Retry after (\d+)s/i);
        const seconds = match ? Number(match[1]) : 45;
        throw new RateLimitError(seconds + 3, text);
      }
      if (response.status === 413 || /PAYLOAD_TOO_LARGE/i.test(text)) {
        throw new PayloadTooLargeError(text);
      }
      if (!response.ok) {
        throw new Error(`LLM HTTP ${response.status}: ${text.slice(0, 400)}`);
      }
      const payload = JSON.parse(text);
      const choice = payload?.choices?.[0];
      const content = choice?.message?.content || '';
      return { content, finishReason: choice?.finish_reason || '' };
    } catch (error) {
      if (error instanceof RateLimitError) {
        console.log(`[generate] rate limited; waiting ${error.seconds}s`);
        await sleep(error.seconds * 1000);
        continue;
      }
      if (error instanceof PayloadTooLargeError) throw error;
      if (attempt === MAX_RETRIES - 1) throw error;
      console.log(`[generate] request failed (${error.message}); retrying`);
      await sleep(3000 * (attempt + 1));
    }
  }
  throw new Error('LLM request exhausted retries');
}

async function generateBatch(batch, evidenceUrlsById) {
  const messages = [
    { role: 'system', content: PROMPT },
    {
      role: 'user',
      content: `请为下面 ${batch.length} 个条目生成四段中文说明。只输出合法 JSON 对象，格式为 {"items":[...]}。\n\n${JSON.stringify({ items: batch })}`,
    },
  ];
  let content;
  let finishReason;
  try {
    ({ content, finishReason } = await callProvider(messages));
  } catch (error) {
    if (error instanceof PayloadTooLargeError && batch.length > 1) {
      const mid = Math.ceil(batch.length / 2);
      console.log(`[generate] prompt too large; splitting batch ${batch.length} -> ${mid}+${batch.length - mid}`);
      const left = await generateBatch(batch.slice(0, mid), evidenceUrlsById);
      const right = await generateBatch(batch.slice(mid), evidenceUrlsById);
      return {
        results: new Map([...left.results, ...right.results]),
        raw: '',
        finishReason: 'split',
        parseError: false,
      };
    }
    throw error;
  }
  if (process.env.GEN_DEBUG === '1') console.log('[generate] raw response:', content.slice(0, 4000));
  const parsed = extractJson(content);
  const outputs = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.items)
      ? parsed.items
      : parsed?.id
        ? [parsed]
        : null;
  if (!outputs) {
    return { results: new Map(), raw: content, finishReason, parseError: true };
  }
  const results = new Map();
  for (const output of outputs) {
    if (!output?.id) continue;
    const item = batch.find((entry) => entry.id === output.id);
    if (!item) continue;
    const normalized = normalizeResult(output, item, evidenceUrlsById.get(item.id) || new Set());
    results.set(item.id, { output, normalized });
  }
  return { results, raw: content, finishReason, parseError: false };
}

async function repairOne(evidence, output, errors, evidenceUrls) {
  const messages = [
    { role: 'system', content: PROMPT },
    {
      role: 'user',
      content: `上一条输出有这些问题：${errors.join('、')}。请只重写这一条，严格满足 prompts/generate.md 的四段与字数规则。输入证据：${JSON.stringify(evidence)}。上次输出：${JSON.stringify(output)}。只输出一个 JSON 对象（不要数组、不要 Markdown）。`,
    },
  ];
  const { content } = await callProvider(messages);
  const parsed = extractJson(content);
  if (!parsed || !parsed.id) return null;
  return normalizeResult(parsed, evidence, evidenceUrls);
}

async function processItem(item, evidence, batchResult, evidenceUrls) {
  const cached = batchResult?.results?.get(item.id);
  let normalized = cached?.normalized;
  let output = cached?.output;

  if (!normalized) {
    console.log(`[generate] ${item.id} missing from batch; retrying individually`);
    try {
      const single = await generateBatch([evidence], new Map([[evidence.id, evidenceUrls]]));
      const entry = single.results.get(evidence.id);
      if (entry) {
        normalized = entry.normalized;
        output = entry.output;
      }
    } catch (error) {
      console.log(`[generate] ${item.id} individual retry failed: ${error.message}`);
    }
  }

  if (!normalized) {
    const applied = applyFallbacks(
      {
        what: '',
        principle: '',
        why_hot: '',
        reception: '',
        reception_source: null,
        stance: '',
        tags: [],
        char_count: 0,
        errors: ['missing_from_batch'],
      },
      item,
    );
    applied.quality_flags.push('missing_from_batch');
    return applied;
  }

  let errors = [...normalized.errors];
  if (errors.length) {
    console.log(`[generate] ${item.id} needs repair: ${errors.join(',')}`);
    const repaired = await repairOne(evidence, output, errors, evidenceUrls);
    if (repaired) {
      normalized = repaired;
      errors = [...repaired.errors];
    }
  }

  const applied = applyFallbacks(normalized, item);
  if (errors.length) applied.quality_flags.push(...errors);
  return applied;
}

async function main() {
  const argDate = process.argv.find((arg) => arg.startsWith('--date='))?.split('=')[1];
  const snapshotPath = argDate
    ? path.join(DAILY_DIR, `${argDate}.json`)
    : path.join(DATA_DIR, 'latest.json');
  const snapshot = readJson(snapshotPath);
  if (!snapshot) throw new Error(`snapshot not found: ${snapshotPath}`);
  const date = argDate || snapshot.date;
  const raw = readJson(path.join(RAW_DIR, `${date}.json`), { items: {} });
  const limit = Number(process.argv.find((arg) => arg.startsWith('--limit='))?.split('=')[1] || 0);

  const allItems = (snapshot.sources || []).flatMap((source) => source.items || []);
  const items = limit > 0 ? allItems.slice(0, limit) : allItems;
  const crossById = buildCrossComments(snapshot, raw);
  const crossMaterialById = buildCrossMaterial(snapshot, raw);
  const evidenceById = new Map();
  const evidenceUrlsById = new Map();

  for (const item of items) {
    const evidence = buildEvidence(
      item,
      raw.items?.[item.id],
      crossById.get(item.id),
      crossMaterialById.get(item.id),
    );
    evidenceById.set(item.id, evidence);
    evidenceUrlsById.set(item.id, evidenceUrlsFrom(evidence));
  }

  console.log(
    `[generate] date=${date} items=${items.length} provider=${IS_POLLINATIONS ? 'pollinations' : OPENAI_KEY ? 'openai' : 'deepseek'} batch=${BATCH_SIZE}`,
  );

  const results = new Map();
  const cacheKeyById = new Map();
  const batches = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) batches.push(items.slice(i, i + BATCH_SIZE));

  for (let index = 0; index < batches.length; index += 1) {
    const batch = batches[index];
    const cacheKeys = new Map();
    const pending = [];
    for (const item of batch) {
      const evidence = evidenceById.get(item.id);
      const key = `${RULES_VERSION}|${PROMPT_HASH}|${item.id}|${hash(JSON.stringify(evidence))}`;
      cacheKeys.set(item.id, key);
      cacheKeyById.set(item.id, key);
      if (cache[key]) results.set(item.id, cache[key]);
      else pending.push(item);
    }
    if (!pending.length) {
      console.log(`[generate] batch ${index + 1}/${batches.length} cached`);
      continue;
    }
    const batchEvidence = pending.map((item) => evidenceById.get(item.id));
    console.log(`[generate] batch ${index + 1}/${batches.length} (${pending.length} items)`);
    let batchResult;
    try {
      batchResult = await generateBatch(batchEvidence, evidenceUrlsById);
    } catch (error) {
      console.log(`[generate] batch failed: ${error.message}; falling back per item`);
      batchResult = { results: new Map(), parseError: true };
    }
    for (const item of pending) {
      const applied = await processItem(
        item,
        evidenceById.get(item.id),
        batchResult,
        evidenceUrlsById.get(item.id) || new Set(),
      );
      results.set(item.id, applied);
      cache[cacheKeys.get(item.id)] = applied;
      writeJson(CACHE_FILE, cache);
    }
  }

  const candidates = [];
  for (const item of items) {
    const result = results.get(item.id);
    if (!result || result.principle !== '原文未说明') continue;
    const rawItem = raw.items?.[item.id];
    const cross = crossById.get(item.id);
    const hasEvidence =
      Boolean(rawItem?.readme || rawItem?.modelCard) ||
      Boolean(rawItem?.comments?.length || rawItem?.discussions?.length || cross?.length);
    if (!hasEvidence) continue;
    candidates.push({
      item,
      evidence: buildPrincipleEvidence(item, rawItem, cross, crossMaterialById.get(item.id)),
    });
  }
  console.log(`[generate] principle repair candidates=${candidates.length}`);
  for (let index = 0; index < candidates.length; index += 3) {
    const batch = candidates.slice(index, index + 3);
    let repaired = new Map();
    try {
      repaired = await repairPrinciplesBatch(batch);
    } catch (error) {
      console.log(`[generate] principle repair batch failed: ${error.message}; retrying individually`);
      for (const candidate of batch) {
        try {
          const single = await repairPrinciplesBatch([candidate]);
          for (const [id, principle] of single) repaired.set(id, principle);
        } catch (inner) {
          console.log(`[generate] principle repair ${candidate.item.id} failed: ${inner.message}`);
        }
      }
    }
    for (const candidate of batch) {
      const principle = repaired.get(candidate.item.id);
      if (!principle || principle === '原文未说明') continue;
      const result = results.get(candidate.item.id);
      if (!result) continue;
      result.principle = principle;
      result.quality_flags = [
        ...new Set(
          (result.quality_flags || [])
            .filter((flag) => flag !== 'principle_fallback' && flag !== 'principle_no_tech')
            .concat('principle_repaired'),
        ),
      ];
      result.char_count =
        countHan(result.what) +
        countHan(result.principle) +
        countHan(result.why_hot) +
        countHan(result.reception);
      const key = cacheKeyById.get(candidate.item.id);
      if (key) cache[key] = result;
    }
    writeJson(CACHE_FILE, cache);
  }

  let generated = 0;
  for (const source of snapshot.sources || []) {
    for (const item of source.items || []) {
      const result = results.get(item.id);
      if (!result) continue;
      Object.assign(item, {
        what: result.what,
        principle: result.principle,
        why_hot: result.why_hot,
        reception: result.reception,
        reception_source: result.reception_source,
        reception_stance: result.stance,
        tags: result.tags,
        char_count: result.char_count,
        quality_flags: result.quality_flags,
        content_generated_at: new Date().toISOString(),
      });
      generated += 1;
    }
  }

  snapshot.schema_version = 2;
  snapshot.content_generated_at = new Date().toISOString();
  writeJson(snapshotPath, snapshot);
  const latest = readJson(path.join(DATA_DIR, 'latest.json'));
  if (latest && latest.date === snapshot.date) {
    writeJson(path.join(DATA_DIR, 'latest.json'), snapshot);
  }
  console.log(`[generate] wrote ${generated} items to ${path.relative(ROOT, snapshotPath)}`);
}

main().catch((error) => {
  console.error('[generate] fatal:', error);
  process.exit(1);
});
