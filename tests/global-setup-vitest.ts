import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';

const ROOT_DIR = process.cwd();
const VITEST_STORAGE_DIR = path.resolve(ROOT_DIR, '.sovra-vitest-storage');
const BASE_URL = 'http://127.0.0.1:3001';

let serverProc: ChildProcess | null = null;
let startedByGlobalSetup = false;

function httpGetStatus(urlStr: string): Promise<number | null> {
  return new Promise((resolve) => {
    const req = http.get(urlStr, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode ?? null);
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
  });
}

function cleanupStorageDir() {
  if (!fs.existsSync(VITEST_STORAGE_DIR)) return;
  try {
    fs.rmSync(VITEST_STORAGE_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch {
    // Best-effort cleanup on Windows SQLite file locks
  }
}

export async function setup() {
  process.env.SOVRA_BASE_URL = BASE_URL;
  process.env.SOVRA_STORAGE_DIR = VITEST_STORAGE_DIR;

  const existingStatus = await httpGetStatus(`${BASE_URL}/api/status`);
  if (existingStatus === 200) {
    return;
  }

  cleanupStorageDir();
  fs.mkdirSync(VITEST_STORAGE_DIR, { recursive: true });

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'test',
    VITEST: 'true',
    SOVRA_FORCE_SERVER: 'true',
    PORT: '3001',
    HTTPS_PORT: '3443',
    SOVRA_STORAGE_DIR: VITEST_STORAGE_DIR,
    SOVRA_THROTTLE_SECRET: process.env.SOVRA_THROTTLE_SECRET || crypto.randomBytes(32).toString('hex'),
    ADMIN_SECRET_KEY: process.env.ADMIN_SECRET_KEY || 'sovra-test-admin-secret-key-32-chars-ok!',
    METRICS_BEARER_TOKEN: process.env.METRICS_BEARER_TOKEN || 'sovra-test-admin-secret-key-32-chars-ok!',
  };

  let bootLogs = '';
  serverProc = spawn(
    process.execPath,
    ['--experimental-strip-types', path.resolve(ROOT_DIR, 'scripts/dev-server.ts')],
    {
      cwd: ROOT_DIR,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  serverProc.stdout?.on('data', (d) => {
    if (bootLogs.length < 4000) bootLogs += String(d);
  });
  serverProc.stderr?.on('data', (d) => {
    if (bootLogs.length < 4000) bootLogs += String(d);
  });
  startedByGlobalSetup = true;

  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    if (serverProc.exitCode !== null) {
      throw new Error(`Vitest globalSetup dev-server exited prematurely with code ${serverProc.exitCode}\nLogs:\n${bootLogs}`);
    }
    const status = await httpGetStatus(`${BASE_URL}/api/status`);
    if (status === 200) {
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error(`Vitest globalSetup timed out waiting for ${BASE_URL}/api/status\nLogs:\n${bootLogs}`);
}

export async function teardown() {
  if (startedByGlobalSetup && serverProc && serverProc.pid) {
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(serverProc.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      } else {
        serverProc.kill('SIGTERM');
      }
    } catch {
      try {
        serverProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    serverProc = null;
    startedByGlobalSetup = false;
  }

  // Wait briefly for Windows file handles on SQLite WAL to release
  await new Promise((r) => setTimeout(r, 200));
  cleanupStorageDir();
}
