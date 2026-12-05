#!/bin/sh
# Daily pipeline for AI 热榜: fetch real data -> build static snapshot -> publish.
# Install the line in crontab.example with `crontab -e` on a machine that can run
# the Trae deployment CLI (or remove AIHOT_DEPLOY=1 to only refresh local files).
set -eu

export PATH="/usr/local/bin:/usr/bin:/bin:${PATH:-}"
cd /workspace/ai-hot
mkdir -p logs

AIHOT_DEPLOY="${AIHOT_DEPLOY:-1}" node scripts/daily.mjs >> logs/daily.log 2>&1
