import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, readJson } from './lib.mjs';

const DIST = path.join(ROOT, 'dist');
const CONFIG = readJson(path.join(ROOT, 'site.config.json'), {});
const SITE_ID = CONFIG.siteId || process.env.AIHOT_SITE_ID || '';
const CLI =
  process.env.TRAE_DEPLOY_BIN ||
  '/data/user/plugins/trae-remote-official/deployment/0.0.43/skills/deployment/scripts/trae-deploy';

if (!SITE_ID) {
  console.error('[ai-hot] missing siteId in site.config.json; publish aborted.');
  process.exit(1);
}
if (!fs.existsSync(CLI)) {
  console.error(`[ai-hot] deployment CLI not found at ${CLI}`);
  process.exit(1);
}
if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('[ai-hot] dist/index.html not found; run `npm run build` first.');
  process.exit(1);
}

const command = (args, { allowFailure = false } = {}) => {
  const result = spawnSync('sh', [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.stderr) process.stderr.write(result.stderr);
  const output = (result.stdout || '').trim();
  let json = null;
  try {
    json = output ? JSON.parse(output) : null;
  } catch {
    json = null;
  }
  if (result.status !== 0 && !allowFailure) {
    console.error(output.slice(0, 4000));
    throw new Error(`CLI failed (${result.status}): ${args[0]} ${args[1] || ''}`);
  }
  return { status: result.status, json, output };
};

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-hot-deploy-'));
const publicDir = path.join(tempRoot, 'public');
const executionConfig = path.join(tempRoot, 'execution-config.json');
let deploymentId = '';

try {
  fs.cpSync(DIST, publicDir, { recursive: true });
  fs.writeFileSync(executionConfig, '{}\n');

  const site = command(['sites', 'get', '--site-id', SITE_ID]);
  const siteData = site.json?.data || {};
  console.log(`[ai-hot] site: ${siteData.name || SITE_ID} · ${siteData.url || CONFIG.siteUrl || ''}`);

  const active =
    siteData.active_deployment || siteData.current_deployment || siteData.latest_deployment;
  if (active && ![9, 10, 11].includes(active.status)) {
    console.log(
      `[ai-hot] site already has an active deployment (${active.deployment_id}); publish skipped.`,
    );
    process.exit(0);
  }

  const title = `AI热榜每日更新 ${new Date().toISOString().slice(0, 10)}`;
  const description =
    'AI热榜（/workspace/ai-hot）：GitHub Trending、Hacker News、Hugging Face 三源每日 AI 热点，移动端优先，含排名变化与 OG 分享卡片。静态数据快照重新发布。';
  const created = command([
    'deployments',
    'create',
    '--site-id',
    SITE_ID,
    '--title',
    title,
    '--description',
    description,
    '--type',
    'static-web',
    '--source-dir',
    tempRoot,
    '--execution-config',
    executionConfig,
    '--app-tags',
    '156,289',
  ]);

  deploymentId =
    created.json?.data?.deployment?.deployment_id ||
    created.json?.data?.deployment_id ||
    created.json?.data?.id ||
    '';
  if (!deploymentId) {
    console.log(created.output.slice(0, 4000));
    throw new Error('deployment id missing from CLI result');
  }
  console.log(`[ai-hot] deployment created: ${deploymentId}`);

  let terminal = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const waited = command(
      ['deployments', 'wait', '--deployment-id', deploymentId, '--timeout-seconds', '600'],
      { allowFailure: true },
    );
    const data = waited.json?.data;
    const deployment = data?.deployment;
    terminal = deployment?.status;
    if (terminal === 9) {
      console.log(`[ai-hot] deployment succeeded: ${deploymentId}`);
      console.log(`[ai-hot] online: ${CONFIG.siteUrl || siteData.url || ''}`);
      process.exit(0);
    }
    if (terminal === 10 || terminal === 11) {
      console.error(`[ai-hot] deployment ended with status ${terminal}`);
      process.exit(1);
    }
    if (waited.status !== 0 && !data) {
      console.error(waited.output.slice(0, 4000));
      break;
    }
    console.log(`[ai-hot] deployment still ${terminal}; waiting...`);
  }

  console.error(`[ai-hot] deployment did not reach success (status ${terminal}).`);
  process.exit(1);
} catch (error) {
  console.error('[ai-hot] publish failed:', error.message);
  process.exit(1);
} finally {
  fs.rmSync(tempRoot, { recursive: true, force: true });
}
