import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA_DIR, DAILY_DIR, readJson } from './lib.mjs';

const BANNED = /强大|领先|优秀|惊艳|值得关注|性能优异/;
const TECH = /MoE|Transformer|RAG|LoRA|RLHF|DPO|diffusion|quantiz|distill|attention|benchmark|context|MCP|agent|embedding|fine-?tun|token|GPU|CUDA|PPO|SFT|KV|FP8|FP4|GGUF|AWQ|GPTQ|Markdown|prompt|skill|coding|LLM|API|CLI|JSON|Python|Rust|Shell|PKI|SSH|多模态|混合专家|注意力|扩散|量化|蒸馏|检索增强|强化学习|微调|对齐|推理|训练|架构|算法|向量|上下文|基准|评测|稀疏|专家|解码|采样|编译|缓存|扩散策略|奖励模型|智能体|技能|模型卡|权重|数据集|提示词|工作流|编排|矩阵乘法|密码学|漏洞|越狱|提示注入|安全对齐|汇编|计费|账单|预算|告警|营收|融资|参数|激活|留存|复现|实验|论文|攻击|生成式|科技股|知识债务|红队|沙箱|权限|密钥|凭证|插件|清单/i;

function countHan(text = '') {
  return (String(text).match(/\p{Script=Han}/gu) || []).length;
}

function canonicalUrl(value = '') {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return '';
  }
}

function rawUrls(raw) {
  const urls = new Set();
  for (const item of Object.values(raw?.items || {})) {
    for (const list of [item.comments, item.discussions, item.cross_comments]) {
      for (const entry of list || []) {
        const url = canonicalUrl(entry.url || '');
        if (url) urls.add(url);
      }
    }
  }
  return urls;
}

function inspectDate(date) {
  const snapshot = readJson(path.join(DAILY_DIR, `${date}.json`));
  if (!snapshot) return null;
  const raw = readJson(path.join(ROOT, 'raw', `${date}.json`), { items: {} });
  const rawUrlSet = rawUrls(raw);
  const items = (snapshot.sources || []).flatMap((source) => source.items || []);
  const report = {
    date,
    schemaVersion: snapshot.schema_version || 1,
    total: items.length,
    overLimit: [],
    banned: [],
    noTech: [],
    principleFallback: 0,
    receptionWithSource: 0,
    receptionWithoutSource: 0,
    badReceptionSource: [],
    charCountMismatch: [],
    maxChars: 0,
  };
  for (const item of items) {
    const hasNew = Boolean(item.what || item.principle || item.why_hot || item.reception);
    if (!hasNew) continue;
    const parts = [item.what, item.principle, item.why_hot, item.reception];
    const counts = parts.map((part) => countHan(part));
    const total = counts.reduce((sum, value) => sum + value, 0);
    report.maxChars = Math.max(report.maxChars, total);
    if (total > 100) report.overLimit.push({ id: item.id, total });
    if (item.principle && item.principle !== '原文未说明' && BANNED.test(item.principle)) {
      report.banned.push(item.id);
    }
    if (
      item.principle &&
      item.principle !== '原文未说明' &&
      !TECH.test(item.principle)
    ) {
      report.noTech.push(item.id);
    }
    if (item.principle === '原文未说明') report.principleFallback += 1;
    if (item.reception && item.reception !== '暂无公开评价') {
      if (item.reception_source) {
        report.receptionWithSource += 1;
        if (rawUrlSet.size && !rawUrlSet.has(canonicalUrl(item.reception_source))) {
          report.badReceptionSource.push(item.id);
        }
      } else {
        report.receptionWithoutSource += 1;
      }
    }
    if (item.char_count !== undefined && item.char_count !== total) {
      report.charCountMismatch.push({
        id: item.id,
        stored: item.char_count,
        computed: total,
      });
    }
  }
  report.receptionCoverage = report.total
    ? Number(((report.receptionWithSource / report.total) * 100).toFixed(1))
    : 0;
  return report;
}

const dates = process.argv
  .filter((arg) => /^--date=/.test(arg))
  .map((arg) => arg.split('=')[1]);
const targetDates = dates.length
  ? dates
  : ['2026-12-04', '2026-12-05', '2026-12-06'].filter((date) =>
      fs.existsSync(path.join(DAILY_DIR, `${date}.json`)),
    );

const reports = targetDates.map(inspectDate).filter(Boolean);
const latest = readJson(path.join(DATA_DIR, 'latest.json'));
console.log(JSON.stringify({ reports, latestDate: latest?.date }, null, 2));

const failed = reports.some(
  (report) =>
    report.overLimit.length ||
    report.banned.length ||
    report.badReceptionSource.length ||
    report.charCountMismatch.length,
);
process.exit(failed ? 1 : 0);
