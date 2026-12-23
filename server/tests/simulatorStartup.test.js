import 'dotenv/config';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { describe, test } from 'node:test';
import {
  startDemoSimulator,
  stopDemoSimulator,
} from '../src/services/matchSimulator.service.js';

function runNodeScript(args, envOverrides = {}, timeoutMs = 15000) {
  const childEnv = { ...process.env, ...envOverrides };
  for (const [key, value] of Object.entries(childEnv)) {
    if (value === undefined) {
      delete childEnv[key];
    }
  }

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timed out waiting for child process. stdout=${stdout} stderr=${stderr}`));
    }, timeoutMs);

    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

describe('Simulator startup and configuration', () => {
  test('starts simulator when SIMULATOR_ENABLED=true and stops gracefully on SIGTERM', async () => {
    const script = `
      import './src/server.js';
      process.stdin.on('data', (chunk) => {
        if (chunk.toString().trim() === 'shutdown') {
          process.emit('SIGTERM', 'SIGTERM');
        }
      });
    `;

    const result = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PORT: '5197',
          NODE_ENV: 'development',
          SIMULATOR_ENABLED: 'true',
          SIMULATOR_INTERVAL_MS: '1000',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';
      let shutdownSent = false;

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
        if (
          !shutdownSent &&
          /\[Simulator\] (Started for match=|Demo match already completed)/.test(stdout)
        ) {
          shutdownSent = true;
          child.stdin.write('shutdown\n');
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      const timer = setTimeout(() => {
        child.kill();
        reject(new Error(`Timed out. stdout=${stdout} stderr=${stderr}`));
      }, 20000);

      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });

    assert.equal(result.code, 0);
    assert.match(result.stdout, /Server listening on port 5197 \(development\)/);
    assert.match(
      result.stdout,
      /\[Simulator\] (Started for match=00000000-0000-4000-8000-000000000001 intervalMs=1000|Demo match already completed)/
    );
    assert.match(result.stdout, /Received SIGTERM\. Shutting down gracefully\.\.\./);
    if (result.stdout.includes('[Simulator] Started')) {
      assert.match(result.stdout, /\[Simulator\] Stopped for match=/);
    }
  });

  test('does not start simulator when SIMULATOR_ENABLED=false', async () => {
    const script = `
      import './src/server.js';
      setTimeout(async () => {
        const res = await fetch('http://127.0.0.1:5198/api/health');
        console.log('HEALTH_CHECK', res.status);
        process.emit('SIGTERM', 'SIGTERM');
      }, 1500);
    `;
    const result = await runNodeScript(['--input-type=module', '-e', script], {
      PORT: '5198',
      NODE_ENV: 'development',
      SIMULATOR_ENABLED: 'false',
    });

    assert.equal(result.code, 0);
    assert.match(result.stdout, /Server listening on port 5198 \(development\)/);
    assert.match(result.stdout, /\[Simulator\] Disabled \(SIMULATOR_ENABLED=false\)/);
    assert.doesNotMatch(result.stdout, /\[Simulator\] Started/);
    assert.match(result.stdout, /HEALTH_CHECK 200/);
  });

  test('uses safe defaults when SIMULATOR_ENABLED is omitted', async () => {
    const devResult = await runNodeScript(
      ['--input-type=module', '-e', "import { env } from './src/config/env.js'; console.log(JSON.stringify({ enabled: env.SIMULATOR_ENABLED, interval: env.SIMULATOR_INTERVAL_MS }));"],
      {
        NODE_ENV: 'development',
        SIMULATOR_ENABLED: undefined,
        DOTENV_CONFIG_PATH: 'tests/.nonexistent.env',
      }
    );
    assert.equal(devResult.code, 0);
    assert.deepEqual(JSON.parse(devResult.stdout.trim()), { enabled: true, interval: 3000 });

    const prodResult = await runNodeScript(
      ['--input-type=module', '-e', "import { env } from './src/config/env.js'; console.log(JSON.stringify({ enabled: env.SIMULATOR_ENABLED, interval: env.SIMULATOR_INTERVAL_MS }));"],
      {
        NODE_ENV: 'production',
        SIMULATOR_ENABLED: undefined,
        DOTENV_CONFIG_PATH: 'tests/.nonexistent.env',
      }
    );
    assert.equal(prodResult.code, 0);
    assert.deepEqual(JSON.parse(prodResult.stdout.trim()), { enabled: false, interval: 3000 });
  });

  test('rejects invalid SIMULATOR_INTERVAL_MS values', async () => {
    for (const badInterval of ['0', '-500', '12.5', 'abc']) {
      const result = await runNodeScript(
        ['--input-type=module', '-e', "import './src/config/env.js';"],
        { SIMULATOR_INTERVAL_MS: badInterval }
      );
      assert.equal(result.code, 1, `Expected exit code 1 for SIMULATOR_INTERVAL_MS=${badInterval}`);
      assert.match(result.stderr, /SIMULATOR_INTERVAL_MS/);
    }
  });

  test('does not start simulator when demo match is already COMPLETED', async () => {
    const sim = await startDemoSimulator(1000, {
      ensureDemo: async () => ({
        match: {
          id: '00000000-0000-4000-8000-000000000001',
          status: 'COMPLETED',
        },
      }),
    });

    assert.equal(sim, null);
    await stopDemoSimulator();
  });

  test('logs initialization failure without crashing server when DB initialization fails', async () => {
    await assert.rejects(
      () =>
        startDemoSimulator(1000, {
          ensureDemo: async () => {
            throw new Error('Simulated DB init failure');
          },
        }),
      /Simulated DB init failure/
    );

    const script = `
      import './src/server.js';
      setTimeout(async () => {
        const res = await fetch('http://127.0.0.1:5199/api/health');
        console.log('HEALTH_CHECK', res.status);
        process.emit('SIGTERM', 'SIGTERM');
      }, 2500);
    `;
    const result = await runNodeScript(
      ['--input-type=module', '-e', script],
      {
        PORT: '5199',
        NODE_ENV: 'development',
        SIMULATOR_ENABLED: 'true',
        DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:59999/invalid',
        DIRECT_URL: 'postgresql://postgres:postgres@127.0.0.1:59999/invalid',
      },
      20000
    );

    assert.equal(result.code, 0);
    assert.match(result.stderr, /\[Simulator\] Initialization failed:/);
    assert.doesNotMatch(result.stdout, /\[Simulator\] Started/);
    assert.match(result.stdout, /HEALTH_CHECK 503/);
  });
});
