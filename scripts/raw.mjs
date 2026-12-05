import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  cleanText,
  fetchJson,
  fetchText,
  readJson,
  truncate,
  writeJson,
} from './lib.mjs';

export const RAW_DIR = path.join(ROOT, 'raw');
const RAW_LIMIT = 2000;
const HF_BASE = process.env.HF_MIRROR || 'https://hf-mirror.com';
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';

function ghHeaders() {
  const headers = { accept: 'application/vnd.github+json' };
  if (GH_TOKEN) headers.authorization = `Bearer ${GH_TOKEN}`;
  return headers;
}

function nullableText(value) {
  const text = cleanText(value || '');
  return text || null;
}

function truncated(value, max) {
  const text = nullableText(value);
  return text ? truncate(text, max) : null;
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}

async function ghApi(pathname) {
  try {
    return await fetchJson(
      `https://api.github.com${pathname}`,
      { headers: ghHeaders(), timeout: 20000 },
      2,
    );
  } catch {
    return null;
  }
}

async function fetchGithubReadme(repo) {
  for (const name of ['README.md', 'readme.md', 'README.MD', 'README.rst']) {
    try {
      const text = await fetchText(
        `https://raw.githubusercontent.com/${repo}/HEAD/${name}`,
        { timeout: 20000 },
        1,
      );
      const cleaned = truncated(text, RAW_LIMIT);
      if (cleaned) return cleaned;
    } catch {
      // Try the next common README filename.
    }
  }
  return null;
}

async function fetchGithubRaw(item) {
  const repo = String(item.title || '').trim();
  if (!repo.includes('/')) {
    return { source: 'github', title: repo, url: item.url, error: 'invalid repo' };
  }
  const [readme, topicsPayload, releasePayload] = await Promise.all([
    fetchGithubReadme(repo),
    ghApi(`/repos/${repo}/topics`),
    ghApi(`/repos/${repo}/releases/latest`),
  ]);
  const topics = Array.isArray(topicsPayload?.names) ? topicsPayload.names : null;
  const release =
    releasePayload && releasePayload.tag_name
      ? {
          tag: releasePayload.tag_name || null,
          name: releasePayload.name || null,
          url: releasePayload.html_url || null,
          body: truncated(releasePayload.body, RAW_LIMIT),
        }
      : null;
  return {
    source: 'github',
    repo,
    title: item.title,
    url: item.url,
    readme,
    topics,
    release,
  };
}

async function fetchHackerNewsRaw(item) {
  const id = String(item.id || '').replace(/^hn:/, '');
  if (!id) return { source: 'hn', title: item.title, url: item.url, error: 'missing id' };
  const payload = await fetchJson(
    `https://hn.algolia.com/api/v1/items/${id}`,
    { timeout: 20000 },
    2,
  );
  const comments = (Array.isArray(payload?.children) ? payload.children : [])
    .filter((child) => child && child.text && !child.dead && !child.deleted)
    .slice(0, 5)
    .map((child) => ({
      author: child.author || null,
      text: truncated(child.text, 600),
      url: `https://news.ycombinator.com/item?id=${child.id}`,
      createdAt: child.created_at || null,
    }))
    .filter((comment) => comment.text);
  return {
    source: 'hn',
    title: item.title,
    titleEn: item.titleEn || null,
    url: item.url,
    discussUrl: item.discussUrl || null,
    comments: comments.length ? comments : null,
  };
}

async function fetchHfCard(modelId) {
  try {
    const text = await fetchText(
      `${HF_BASE}/${modelId}/raw/main/README.md`,
      { timeout: 25000 },
      2,
    );
    return truncated(text, RAW_LIMIT);
  } catch {
    return null;
  }
}

async function fetchHfDiscussions(modelId) {
  let payload;
  try {
    payload = await fetchJson(
      `${HF_BASE}/api/models/${modelId}/discussions?p=0`,
      { timeout: 20000 },
      2,
    );
  } catch {
    return null;
  }
  const discussions = (Array.isArray(payload?.discussions) ? payload.discussions : [])
    .filter((entry) => entry && !entry.isPullRequest)
    .slice(0, 3);
  const enriched = await mapLimitDiscussions(discussions, modelId);
  return enriched.length ? enriched : null;
}

async function mapLimitDiscussions(discussions, modelId) {
  return mapLimit(discussions, 2, async (discussion) => {
    let commentText = null;
    if (discussion.numComments > 0) {
      try {
        const detail = await fetchJson(
          `${HF_BASE}/api/models/${modelId}/discussions/${discussion.num}`,
          { timeout: 20000 },
          1,
        );
        const events = (Array.isArray(detail?.events) ? detail.events : []).filter(
          (event) => event?.type === 'comment',
        );
        const comments = events
          .map((event) => event?.data?.latest?.raw)
          .filter(Boolean)
          .slice(0, 3);
        if (comments.length) commentText = truncated(comments.join('\n'), 600);
      } catch {
        // Fall back to the discussion title below.
      }
    }
    return {
      title: discussion.title || null,
      url: `https://huggingface.co/${modelId}/discussions/${discussion.num}`,
      author: discussion.author?.name || null,
      numComments: discussion.numComments || 0,
      excerpt: commentText || discussion.title || null,
      createdAt: discussion.createdAt || null,
    };
  });
}

async function fetchHuggingFaceRaw(item) {
  const modelId = String(item.title || '').trim();
  const [modelCard, discussions] = await Promise.all([
    fetchHfCard(modelId),
    fetchHfDiscussions(modelId),
  ]);
  return {
    source: 'hf',
    modelId,
    title: item.title,
    url: item.url,
    pipeline_tag: item.meta?.pipelineTag || null,
    tags: Array.isArray(item.tags) && item.tags.length ? item.tags : null,
    modelCard,
    discussions,
  };
}

export async function buildRawItem(item) {
  if (item.source === 'github') return fetchGithubRaw(item);
  if (item.source === 'hn') return fetchHackerNewsRaw(item);
  if (item.source === 'hf') return fetchHuggingFaceRaw(item);
  return { source: item.source, title: item.title, url: item.url, error: 'unknown source' };
}

export async function buildRawForDate(date, snapshot, { write = true } = {}) {
  const items = (snapshot?.sources || []).flatMap((source) => source.items || []);
  const entries = {};
  await mapLimit(items, 3, async (item) => {
    try {
      entries[item.id] = await buildRawItem(item);
    } catch (error) {
      entries[item.id] = {
        source: item.source,
        title: item.title,
        url: item.url,
        error: error.message,
      };
    }
  });
  const raw = {
    date,
    schema_version: 1,
    generatedAt: new Date().toISOString(),
    items: entries,
  };
  if (write) {
    fs.mkdirSync(RAW_DIR, { recursive: true });
    writeJson(path.join(RAW_DIR, `${date}.json`), raw);
  }
  return raw;
}

if (process.argv[1] && process.argv[1].endsWith('raw.mjs')) {
  const date = process.argv.find((arg) => arg.startsWith('--date='))?.split('=')[1];
  if (!date) {
    console.error('usage: node scripts/raw.mjs --date=YYYY-MM-DD');
    process.exit(1);
  }
  const snapshot = readJson(path.join(ROOT, 'data', 'daily', `${date}.json`));
  if (!snapshot) {
    console.error(`snapshot not found: data/daily/${date}.json`);
    process.exit(1);
  }
  const raw = await buildRawForDate(date, snapshot);
  console.log(`[ai-hot] wrote raw/${date}.json for ${Object.keys(raw.items).length} items`);
}
