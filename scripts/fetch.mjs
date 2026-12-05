import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import {
  ROOT,
  DATA_DIR,
  DAILY_DIR,
  cleanText,
  compactNumber,
  dateInTz,
  fetchJson,
  fetchText,
  formatNumber,
  readJson,
  slugify,
  timeLabelInTz,
  translateAll,
  truncate,
  weekdayInTz,
  writeJson,
} from './lib.mjs';
import { buildRawForDate } from './raw.mjs';

const MAX_ITEMS = 10;

/* ------------------------------------------------------------------ */
/* GitHub Trending                                                     */
/* ------------------------------------------------------------------ */

const GH_STRONG = [
  /\bai\b/i,
  /\bllms?\b/i,
  /\bgpt\b/i,
  /chatgpt|openai|anthropic|claude|gemini|deepseek|qwen|llama|mistral|grok|hugging ?face/i,
  /\bmcp\b|model context protocol/i,
  /\bagentic\b|multi-?agent/i,
  /generative|diffusion|multimodal|vision-language|text-to-image|image generation/i,
  /machine learning|deep learning|neural|transformer|inference|fine-?tun\w*|embedding|ai safety|alignment/i,
  /\bcursor\b|copilot|coding agent|code assistant/i,
];

const GH_MEDIUM = [
  /\bagents?\b/i,
  /\bnvidia\b|cuda|\bgpu\b/i,
  /\bmodel\b|\bllm\b/i,
  /\bskills?\b/i,
];

function ghScore(text) {
  const value = text || '';
  let score = 0;
  for (const re of GH_STRONG) if (re.test(value)) score += 3;
  for (const re of GH_MEDIUM) if (re.test(value)) score += 1;
  return score;
}

function ghCategory(text) {
  const value = text || '';
  if (/mcp|model context protocol|devtools/i.test(value)) return 'MCP 工具';
  if (/trading|finance|quant/i.test(value)) return 'AI 金融';
  if (/secrets|security|privacy/i.test(value)) return 'AI 基础设施';
  if (/generative ui|\bui\b|diagram|design/i.test(value)) return '生成式 UI';
  if (/\bskills?\b|agent|agentic|worker|superpowers/i.test(value)) return 'Agent 工具';
  if (/cursor|copilot|coding|code\b|programming/i.test(value)) return 'AI 编程工具';
  if (/video|clip/i.test(value)) return 'AI 视频';
  if (/model|llm|inference|training/i.test(value)) return '模型与推理';
  if (/math|lean/i.test(value)) return 'AI 数学';
  return 'AI 开源项目';
}

function parseGitHubTrending(html, window) {
  const $ = cheerio.load(html);
  const items = [];
  $('article.Box-row').each((index, el) => {
    const node = $(el);
    const repo = (node.find('h2 a').first().attr('href') || '').replace(/^\//, '').trim();
    if (!repo || !repo.includes('/')) return;
    const description = cleanText(node.find('p').first().text());
    const language = cleanText(node.find('[itemprop="programmingLanguage"]').first().text());
    const stars = Number(
      cleanText(node.find('a[href$="/stargazers"]').first().text()).replace(/,/g, ''),
    ) || 0;
    const forks = Number(
      cleanText(node.find('a[href$="/forks"]').first().text()).replace(/,/g, ''),
    ) || 0;
    const text = cleanText(node.text());
    const gained = text.match(/([\d,]+)\s+stars (today|this week)/i);
    const starsGained = Number((gained?.[1] || '0').replace(/,/g, '')) || 0;
    items.push({
      id: `gh:${repo}`,
      repo,
      description,
      language,
      stars,
      forks,
      starsGained,
      window,
      position: index + 1,
    });
  });
  return items;
}

async function fetchReadmeHint(repo) {
  try {
    const html = await fetchText(`https://github.com/${repo}`, { timeout: 25000 }, 2);
    const $ = cheerio.load(html);
    const article = $('article.markdown-body').first();
    if (!article.length) return '';
    const blocks = article.find('p');
    for (let i = 0; i < blocks.length; i += 1) {
      const text = cleanText($(blocks[i]).html() || '');
      if (text.length < 24 || text.length > 400) continue;
      if (/^(table of contents|contents|installation|usage|license|contributing)$/i.test(text)) {
        continue;
      }
      return truncate(text, 190);
    }
  } catch {
    // Best effort only.
  }
  return '';
}

async function getGitHub() {
  const [dailyHtml, weeklyHtml] = await Promise.all([
    fetchText('https://github.com/trending?since=daily', { timeout: 30000 }),
    fetchText('https://github.com/trending?since=weekly', { timeout: 30000 }),
  ]);
  const daily = parseGitHubTrending(dailyHtml, 'daily');
  const weekly = parseGitHubTrending(weeklyHtml, 'weekly');

  // Some trending repos ship without a description; read the README tagline
  // before scoring so they are not dropped from the AI filter by accident.
  await Promise.all(
    [...daily, ...weekly]
      .filter((entry) => !entry.description)
      .map(async (entry) => {
        entry.description = await fetchReadmeHint(entry.repo);
      }),
  );

  const scoreEntry = (entry) =>
    ghScore(`${entry.repo.replace('/', ' ')} ${entry.description} ${entry.language}`);

  const picked = [];
  for (const entry of daily) {
    if (scoreEntry(entry) >= 2) picked.push(entry);
  }

  const pickedIds = new Set(picked.map((entry) => entry.id));
  const weeklyExtras = weekly
    .filter((entry) => !pickedIds.has(entry.id) && scoreEntry(entry) >= 2)
    .sort((a, b) => b.starsGained - a.starsGained)
    .slice(0, Math.max(0, MAX_ITEMS - picked.length));

  const selected = [...picked, ...weeklyExtras].slice(0, MAX_ITEMS);

  return selected;
}

/* ------------------------------------------------------------------ */
/* Hacker News                                                         */
/* ------------------------------------------------------------------ */

const HN_STRONG = [
  /\bai\b/i,
  /\bllms?\b/i,
  /\bgpt\b|chatgpt/i,
  /openai|anthropic|claude|gemini|deepseek|qwen|llama|mistral|grok|xai|hugging ?face/i,
  /machine learning|deep learning|neural|diffusion|multimodal|inference|fine-?tun\w*|open-weight|open weights|generative|model context protocol/i,
  /\bagentic\b|ai safety|alignment/i,
];

const HN_MEDIUM = [
  /\bmodel\b|\bmodels\b/i,
  /\bagents?\b/i,
  /\bnvidia\b|\bgpu\b|\bcuda\b/i,
  /\bmcp\b/i,
  /\bcursor\b|copilot/i,
  /robotics|autonomous/i,
  /embedding|\brag\b|prompt/i,
];

function hnScore(title) {
  let score = 0;
  for (const re of HN_STRONG) if (re.test(title)) score += 3;
  for (const re of HN_MEDIUM) if (re.test(title)) score += 1;
  return score;
}

function hnReason(title) {
  const value = title.toLowerCase();
  if (/show hn/.test(value)) return '作者亲自发布，迅速引发围观';
  if (/ask hn/.test(value)) return '开放式提问，引发大量讨论';
  if (/open.?source|open.?weight|weights|github/.test(value))
    return '开源模型与权重进展，吸引开发者关注';
  if (/launch|release|available|announce|introduc|unveil/.test(value))
    return '新品与新模型发布，吸引大量关注';
  if (/benchmark|beats|outperform|faster|sota|vs\.?\s|comparison/.test(value))
    return '性能对比与实测结果，引爆技术讨论';
  if (
    /lawsuit|ban\b|privacy|surveillance|security|breach|scandal|struggl|layoff|job|capital|funding|bubble/.test(
      value,
    )
  ) {
    return '争议与行业冲击，引发激烈讨论';
  }
  if (/how|why|what|future|behind|after|lessons|guide/.test(value))
    return '深度观点与趋势判断，引发思考';
  return '社区讨论热度快速攀升';
}

async function getHackerNews() {
  const now = Math.floor(Date.now() / 1000);
  const terms = [
    'AI',
    'LLM',
    'GPT',
    'Claude',
    'OpenAI',
    'Anthropic',
    'Qwen',
    'DeepSeek',
    'agent',
    'model',
    'Hugging Face',
    'Nvidia',
    'inference',
    'multimodal',
    'AI safety',
  ];

  const responses = await Promise.all(
    terms.map(async (term) => {
      const url =
        'https://hn.algolia.com/api/v1/search?query=' +
        encodeURIComponent(term) +
        `&tags=story&numericFilters=created_at_i>${now - 26 * 3600}&hitsPerPage=40`;
      try {
        return await fetchJson(url, { timeout: 25000 }, 2);
      } catch {
        return { hits: [] };
      }
    }),
  );

  let frontPage = { hits: [] };
  try {
    frontPage = await fetchJson(
      'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=100',
      { timeout: 25000 },
      2,
    );
  } catch {
    // Front page is a bonus signal.
  }

  const merged = new Map();
  for (const payload of [...responses, frontPage]) {
    for (const hit of payload?.hits || []) {
      if (!hit?.objectID || !hit.title) continue;
      if (hit.dead || hit.deleted) continue;
      const createdAt = new Date(hit.created_at).getTime();
      if (Number.isNaN(createdAt) || Date.now() - createdAt > 36 * 3600 * 1000) continue;
      if (!merged.has(hit.objectID)) merged.set(hit.objectID, hit);
    }
  }

  let candidates = [...merged.values()]
    .filter((hit) => hnScore(hit.title) >= 2)
    .filter((hit) => (hit.points || 0) >= 30)
    .sort((a, b) => (b.points || 0) - (a.points || 0) || (b.num_comments || 0) - (a.num_comments || 0));

  if (candidates.length < 8) {
    candidates = [...merged.values()]
      .filter((hit) => hnScore(hit.title) >= 2)
      .filter((hit) => (hit.points || 0) >= 10)
      .sort((a, b) => (b.points || 0) - (a.points || 0));
  }

  return candidates.slice(0, MAX_ITEMS).map((hit, index) => {
    let domain = '';
    try {
      domain = hit.url ? new URL(hit.url).hostname.replace(/^www\./, '') : 'news.ycombinator.com';
    } catch {
      domain = 'news.ycombinator.com';
    }
    const hnUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
    return {
      id: `hn:${hit.objectID}`,
      titleEn: cleanText(hit.title),
      domain,
      points: hit.points || 0,
      comments: hit.num_comments || 0,
      createdAt: hit.created_at,
      url: hit.url || hnUrl,
      discussUrl: hnUrl,
      position: index + 1,
    };
  });
}

/* ------------------------------------------------------------------ */
/* Hugging Face                                                        */
/* ------------------------------------------------------------------ */

const PIPELINE_ZH = {
  'text-generation': '文本生成',
  'image-text-to-text': '图文多模态',
  'text-to-image': '文生图',
  'text-to-video': '文生视频',
  'image-to-video': '图生视频',
  'automatic-speech-recognition': '语音识别',
  'text-to-speech': '语音合成',
  'text-to-audio': '音频生成',
  'audio-classification': '音频分类',
  'feature-extraction': '特征提取',
  'sentence-similarity': '句向量',
  'image-classification': '图像分类',
  'object-detection': '目标检测',
  'image-segmentation': '图像分割',
  'depth-estimation': '深度估计',
  'visual-question-answering': '视觉问答',
  'zero-shot-image-classification': '零样本图像分类',
  'reinforcement-learning': '强化学习',
  'tabular-classification': '表格分类',
  'time-series-forecasting': '时间序列',
  'any-to-any': '任意模态转换',
};

const HF_TAG_ZH = {
  moe: 'MoE 架构',
  gguf: 'GGUF 量化',
  '8-bit': '8-bit 量化',
  mxfp4: 'MXFP4 量化',
  quantized: '量化版本',
  reasoning: '推理',
  coding: '代码',
  conversational: '对话',
  multimodal: '多模态',
  vision: '视觉',
  'vision-language': '视觉语言',
  agent: 'Agent',
  embedding: '向量嵌入',
  'text-embeddings-inference': '向量推理',
  'endpoints-compatible': '可直接部署',
  'eval-results': '含评测结果',
  'custom_code': '自定义代码',
};

function hfTagLabel(tag) {
  if (HF_TAG_ZH[tag]) return HF_TAG_ZH[tag];
  if (tag.startsWith('license:')) {
    const license = tag.slice(8);
    if (license === 'apache-2.0') return 'Apache-2.0';
    if (license === 'mit') return 'MIT';
    if (license === 'other') return '自定义许可';
    return license;
  }
  return '';
}

async function getHuggingFace() {
  const data = await fetchJson(
    'https://hf-mirror.com/api/models?sort=trendingScore&direction=-1&limit=40',
    { timeout: 30000 },
    3,
  );
  return (Array.isArray(data) ? data : [])
    .filter((model) => model?.id && !model.private)
    .slice(0, MAX_ITEMS)
    .map((model, index) => {
      const tags = Array.isArray(model.tags) ? model.tags : [];
      const tagLabels = tags
        .map(hfTagLabel)
        .filter(Boolean)
        .filter((value, i, arr) => arr.indexOf(value) === i)
        .slice(0, 3);
      return {
        id: `hf:${model.id}`,
        modelId: model.id,
        pipelineTag: model.pipeline_tag || '',
        likes: model.likes || 0,
        downloads: model.downloads || 0,
        trendingScore: Math.round(model.trendingScore || 0),
        createdAt: model.createdAt || '',
        tagLabels,
        position: index + 1,
      };
    });
}

/* ------------------------------------------------------------------ */
/* Summaries & ranking                                                 */
/* ------------------------------------------------------------------ */

function ghItem(entry, rank, translations) {
  const descriptionZh = (translations.get(cleanText(entry.description)) || '').replace(
    /[。.!！?？；;，,]\s*$/,
    '',
  );
  const category = ghCategory(`${entry.repo} ${entry.description}`);
  const language = entry.language || '开源';
  const gainUnit = entry.window === 'daily' ? '今日' : '本周';
  const gain = formatNumber(entry.starsGained);
  const categoryPhrase = `${/^[A-Za-z]/.test(category) ? ' ' : ''}${category}${/[A-Za-z0-9]$/.test(category) ? ' ' : ''}项目`;

  const what = descriptionZh ? `「${truncate(descriptionZh, 96)}」` : `「${entry.repo}」`;
  const summary = descriptionZh
    ? `${what}是一个用 ${language} 编写的${categoryPhrase}，${gainUnit}新增 ${gain} Star，登上 GitHub ${entry.window === 'daily' ? '今日' : '本周'}趋势榜。`
    : `${what}是 ${entry.repo.split('/')[0]} 开源的 ${language} 项目，${gainUnit}新增 ${gain} Star，登上 GitHub ${entry.window === 'daily' ? '今日' : '本周'}趋势榜。`;

  return {
    id: entry.id,
    slug: slugify(`gh-${entry.repo}`),
    source: 'github',
    rank,
    title: entry.repo,
    summary,
    descriptionEn: truncate(entry.description, 220),
    url: `https://github.com/${entry.repo}`,
    urlLabel: 'GitHub',
    tags: [language, category, entry.window === 'daily' ? '日榜' : '周榜'],
    metrics: [
      { label: '总 Star', value: compactNumber(entry.stars) },
      { label: `${gainUnit}新增`, value: `+${gain}` },
    ],
    heat: entry.starsGained,
    meta: {
      language: entry.language,
      stars: entry.stars,
      forks: entry.forks,
      starsGained: entry.starsGained,
      window: entry.window,
    },
  };
}

function hnItem(hit, rank, translations) {
  const titleZh = translations.get(hit.titleEn) || hit.titleEn;
  const reason = hnReason(hit.titleEn);
  return {
    id: hit.id,
    slug: slugify(`hn-${hit.id.replace('hn:', '')}`),
    source: 'hn',
    rank,
    title: titleZh,
    titleEn: hit.titleEn,
    summary: `${reason}；HN 目前获得 ${formatNumber(hit.points)} 分、${formatNumber(hit.comments)} 条评论，是今日 AI 讨论焦点。`,
    url: hit.url,
    urlLabel: hit.domain,
    discussUrl: hit.discussUrl,
    tags: [hit.domain],
    metrics: [
      { label: '热度', value: formatNumber(hit.points) },
      { label: '评论', value: formatNumber(hit.comments) },
    ],
    heat: hit.points,
    meta: { points: hit.points, comments: hit.comments, createdAt: hit.createdAt },
  };
}

function inferPipeline(model) {
  if (PIPELINE_ZH[model.pipelineTag]) return PIPELINE_ZH[model.pipelineTag];
  const value = `${model.modelId} ${(model.tags || []).join(' ')}`;
  if (/super-?resolution|imagesr|\bsr\b/i.test(value)) return '图像超分';
  if (/text-to-image|flux|diffusion|svg/i.test(value)) return '图像生成';
  if (/text-to-video|image-to-video|video/i.test(value)) return '视频生成';
  if (/whisper|speech|audio/i.test(value)) return '语音';
  if (/embed|sentence|rerank/i.test(value)) return '向量检索';
  return 'AI';
}

function hfItem(model, rank) {
  const org = model.modelId.split('/')[0];
  const pipeline = inferPipeline(model);
  let fresh = false;
  if (model.createdAt) {
    const ageDays = (Date.now() - new Date(model.createdAt).getTime()) / 86400000;
    fresh = ageDays >= 0 && ageDays <= 14;
  }
  const tagLabels = model.tagLabels.filter((tag) => !tag.startsWith('Apache') && tag !== 'MIT');
  return {
    id: model.id,
    slug: slugify(`hf-${model.modelId}`),
    source: 'hf',
    rank,
    title: model.modelId,
    summary: `「${model.modelId}」是 ${org} 发布的${pipeline}开源模型，${fresh ? '刚上线便冲上趋势榜' : '社区热度持续攀升'}，累计 ${formatNumber(model.likes)} 个赞、${formatNumber(model.trendingScore)} 趋势分。`,
    url: `https://huggingface.co/${model.modelId}`,
    urlLabel: 'Hugging Face',
    tags: [pipeline, ...tagLabels].slice(0, 3),
    metrics: [
      { label: '趋势分', value: formatNumber(model.trendingScore) },
      { label: '点赞', value: compactNumber(model.likes) },
      { label: '下载', value: compactNumber(model.downloads) },
    ],
    heat: model.trendingScore,
    meta: {
      pipelineTag: model.pipelineTag,
      likes: model.likes,
      downloads: model.downloads,
      createdAt: model.createdAt,
    },
  };
}

function applyRankChange(items, previousItems) {
  const previousRanks = new Map((previousItems || []).map((item) => [item.id, item.rank]));
  return items.map((item) => {
    if (!previousRanks.has(item.id)) {
      return { ...item, prevRank: null, delta: null, status: 'new' };
    }
    const prevRank = previousRanks.get(item.id);
    const delta = prevRank - item.rank;
    return {
      ...item,
      prevRank,
      delta,
      status: delta > 0 ? 'up' : delta < 0 ? 'down' : 'same',
    };
  });
}

function findPreviousSnapshot(today) {
  if (!fs.existsSync(DAILY_DIR)) return null;
  const dates = fs
    .readdirSync(DAILY_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
    .map((name) => name.replace('.json', ''))
    .filter((date) => date < today)
    .sort()
    .reverse();
  if (!dates.length) return null;
  return readJson(path.join(DAILY_DIR, `${dates[0]}.json`), null);
}

function updateDaysIndex() {
  const files = fs
    .readdirSync(DAILY_DIR)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name));
  const days = files
    .map((name) => {
      const payload = readJson(path.join(DAILY_DIR, name), null);
      if (!payload) return null;
      return {
        date: payload.date,
        total: payload.stats?.total || 0,
        generatedAt: payload.generatedAt,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .slice(0, 10);
  writeJson(path.join(DATA_DIR, 'days.json'), { days, updatedAt: new Date().toISOString() });
}

/* ------------------------------------------------------------------ */

async function main() {
  const argDate = process.argv.find((arg) => arg.startsWith('--date='))?.split('=')[1];
  const today = argDate || dateInTz();
  console.log(`[ai-hot] fetching sources for ${today} (${weekdayInTz(today)})`);

  const [github, hn, hf] = await Promise.all([
    getGitHub().catch((error) => {
      console.error('[ai-hot] GitHub failed:', error.message);
      return [];
    }),
    getHackerNews().catch((error) => {
      console.error('[ai-hot] HN failed:', error.message);
      return [];
    }),
    getHuggingFace().catch((error) => {
      console.error('[ai-hot] HF failed:', error.message);
      return [];
    }),
  ]);

  if (!github.length && !hn.length && !hf.length) {
    throw new Error('All data sources failed; refusing to write an empty snapshot.');
  }

  console.log(
    `[ai-hot] raw items: github=${github.length}, hn=${hn.length}, hf=${hf.length}; translating…`,
  );

  const toTranslate = [
    ...github.map((entry) => entry.description),
    ...hn.map((hit) => hit.titleEn),
  ];
  const translations = await translateAll(toTranslate, { concurrency: 3, delay: 420 });

  const sourceItems = {
    github: github.map((entry, index) => ghItem(entry, index + 1, translations)),
    hn: hn.map((hit, index) => hnItem(hit, index + 1, translations)),
    hf: hf.map((model, index) => hfItem(model, index + 1)),
  };

  const previous = findPreviousSnapshot(today);
  const prevBySource = {
    github: previous?.sources?.find((source) => source.key === 'github')?.items || [],
    hn: previous?.sources?.find((source) => source.key === 'hn')?.items || [],
    hf: previous?.sources?.find((source) => source.key === 'hf')?.items || [],
  };

  const sources = [
    {
      key: 'github',
      name: 'GitHub',
      subtitle: '趋势仓库（日榜 + 周榜）',
      color: '#a78bfa',
      items: applyRankChange(sourceItems.github, prevBySource.github),
    },
    {
      key: 'hn',
      name: 'Hacker News',
      subtitle: '今日 AI 热帖',
      color: '#ff8a4c',
      items: applyRankChange(sourceItems.hn, prevBySource.hn),
    },
    {
      key: 'hf',
      name: 'Hugging Face',
      subtitle: '趋势模型',
      color: '#ffd166',
      items: applyRankChange(sourceItems.hf, prevBySource.hf),
    },
  ];

  const total = sources.reduce((sum, source) => sum + source.items.length, 0);
  const newCount = sources.reduce(
    (sum, source) => sum + source.items.filter((item) => item.status === 'new').length,
    0,
  );
  const generatedAt = new Date().toISOString();

  const payload = {
    schema_version: 2,
    date: today,
    weekday: weekdayInTz(today),
    generatedAt,
    generatedLabel: timeLabelInTz(new Date(generatedAt)),
    previousDate: previous?.date || null,
    hasPrevious: Boolean(previous),
    updateNote: '每日 08:00（北京时间）自动更新',
    sources,
    stats: { total, newCount },
  };

  writeJson(path.join(DAILY_DIR, `${today}.json`), payload);
  writeJson(path.join(DATA_DIR, 'latest.json'), payload);
  updateDaysIndex();

  console.log(
    `[ai-hot] wrote data/daily/${today}.json · ${total} items (${newCount} new) · previous=${previous?.date || 'none'}`,
  );
  for (const source of sources) {
    console.log(`  ${source.name}: ${source.items.length}`);
  }
  try {
    const raw = await buildRawForDate(today, payload);
    console.log(`[ai-hot] wrote raw/${today}.json (${Object.keys(raw.items).length} items)`);
  } catch (error) {
    console.error('[ai-hot] raw enrichment failed:', error.message);
  }
  console.log(`[ai-hot] project root: ${ROOT}`);
}

main().catch((error) => {
  console.error('[ai-hot] fatal:', error);
  process.exit(1);
});
