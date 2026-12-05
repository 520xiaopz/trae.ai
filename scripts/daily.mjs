import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, DATA_DIR } from './lib.mjs';

const LOCK = path.join(DATA_DIR, '.cache', 'daily.lock');
fs.mkdirSync(path.dirname(LOCK), { recursive: true });

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

if (fs.existsSync(LOCK)) {
  const pid = Number(fs.readFileSync(LOCK, 'utf8').trim());
  if (pid && isRunning(pid)) {
    console.log(`[ai-hot] another daily run is in progress (pid ${pid}); exiting.`);
    process.exit(0);
  }
  fs.rmSync(LOCK, { force: true });
}
fs.writeFileSync(LOCK, String(process.pid));

function run(script) {
  console.log(`\n[ai-hot] node scripts/${script}`);
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', script)], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(`scripts/${script} exited with ${result.status}`);
  }
}

try {
  run('fetch.mjs');
  run('generate.mjs');
  run('build.mjs');
  if (process.env.AIHOT_DEPLOY === '1') {
    run('deploy.mjs');
  } else {
    console.log('\n[ai-hot] AIHOT_DEPLOY is not 1; skipped publishing. dist is ready.');
  }
  console.log('[ai-hot] daily run complete.');
} finally {
  fs.rmSync(LOCK, { force: true });
}
