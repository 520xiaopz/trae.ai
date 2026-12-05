# AI 热榜

每天汇总 GitHub Trending、Hacker News、Hugging Face 三个来源的 AI 热事。每条包含：

- **是什么**：一句话说清条目类别
- **原理**：机制 + 效果，含至少一个技术名词
- **为什么火**：触发事件或可量化数据
- **圈内评价**：来自真实评论，带可追溯链接；没有则写「暂无公开评价」

线上地址：**https://520xiaopz.github.io/trae.ai/**

## 每日更新

GitHub Actions 每天 **08:00（北京时间）** 运行：

1. `scripts/fetch.mjs` 抓取三源榜单，写入 `data/daily/YYYY-MM-DD.json`
2. `scripts/raw.mjs` 补抓原始材料，写入 `raw/YYYY-MM-DD.json`
3. `scripts/generate.mjs` 调用模型生成四段中文说明并校验
4. `scripts/build.mjs` 构建静态站与 OG 图
5. GitHub Pages 发布；`scripts/notify.mjs` 发送邮件摘要

工作流：`.github/workflows/daily.yml`，cron `0 0 * * *`（UTC）。

## 数据 schema（v2）

快照顶层新增 `schema_version: 2`。每条新增：

| 字段 | 类型 | 说明 |
|---|---|---|
| `what` | string | 是什么，≤15 汉字 |
| `principle` | string | 原理，≤45 汉字；材料不足为「原文未说明」 |
| `why_hot` | string | 为什么火，≤15 汉字 |
| `reception` | string | 圈内评价，≤20 汉字；无评价为「暂无公开评价」 |
| `reception_source` | string \| null | 评价原文链接 |
| `reception_stance` | string | 看好 / 质疑 / 观望 / 无 |
| `tags` | string[] | 2-4 个可点击筛选标签 |
| `char_count` | number | 四段汉字总数，不含标点/数字/英文/链接 |
| `quality_flags` | string[] | 生成/校验标记，例如 `principle_repaired` |

旧快照（无以上字段）仍可正常渲染：前端回退到 `summary`，隐藏缺失段落；不报错。

## 原始材料

`raw/YYYY-MM-DD.json` 按条目 id 保存：

- GitHub：README 前 2000 字、topics、最近一次 release notes
- Hugging Face：model card 前 2000 字、pipeline_tag、tags、社区讨论
- Hacker News：前 5 条评论原文与评论链接

抓不到时写 `null`，不用空字符串冒充。Hugging Face 通过 `hf-mirror.com` 抓取，页面引用仍使用 `huggingface.co` 原始链接。

## 内容生成与校验

Prompt 在 [`prompts/generate.md`](prompts/generate.md)，与代码一起版本管理。生成器 `scripts/generate.mjs`：

- 默认使用 Pollinations 匿名 OpenAI 兼容接口（无 key）；免费档限制约 1 请求/45 秒/IP，单请求 16,000 字符，因此按 3 条/批生成。如配置 `OPENAI_API_KEY` 或 `DEEPSEEK_API_KEY`，自动切换。
- 批量 JSON 输出；超限（413）自动二分批次。
- 字段级校验：汉字数、禁用词、技术名词、评价必须带证据链接。
- 超限/不达标重试一次；仍不达标降级：`principle` →「原文未说明」，`reception` →「暂无公开评价」。
- 生成结果按 `prompt + 证据` 哈希缓存到 `data/.cache/generations.json`（不提交）。

## 回填范围

- `2026-12-04`、`2026-12-05`：已回填 `what / principle / why_hot / reception / reception_source / tags / char_count`；使用**当前可抓到的原始材料**，不是历史时点快照。
- `2026-12-06`：按正常每日流程生成。
- 回填失败的单个条目保留原字段；页面不做特殊标记。

## 已知限制

- Pollinations 匿名档有速率与 16k 字符限制；每日运行约 10-15 分钟，可能因共享 IP 触发 402 退避。
- GitHub/HF 的“圈内评价”覆盖依赖公开评论/讨论；没有代表性评论时显示「暂无公开评价」，不编造。
- Hugging Face 在部分网络环境不可直连；raw 抓取依赖镜像，引用链接仍为官方地址。
- 生成内容基于当日材料，仍可能有翻译/压缩误差；以原文链接为准。
- 旧 Trae 站点保留但不再自动更新；主站为 GitHub Pages。

## 本地命令

```bash
npm ci
npm run fetch                 # 抓取当日榜单 + raw
node scripts/generate.mjs     # 生成四段内容
npm run build                 # 构建 dist
node scripts/raw.mjs --date=2026-12-05
node scripts/generate.mjs --date=2026-12-05
node scripts/verify.mjs       # 字数/禁用词/评价覆盖率检查
```

本地生成需要网络；GitHub API 可用 `GITHUB_TOKEN=$(gh auth token)` 提高限额。未配置 OpenAI/DeepSeek key 时走 Pollinations 匿名接口。

## 验收

```bash
node scripts/verify.mjs
grep -RInE '强大|领先|优秀|惊艳|值得关注|性能优异' data/latest.json data/daily/2026-12-0*.json
```

`verify.mjs` 输出每日的 `maxChars`、超限条目、禁用词、技术名词缺失、评价链接覆盖率等。
