import { spawnSync } from 'node:child_process';

const res = spawnSync(
  process.execPath,
  ['--import', 'tsx', '--test', 'src/tests/runner.ts'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      NODE_ENV: 'test',
    },
  }
);

process.exit(res.status ?? 1);
