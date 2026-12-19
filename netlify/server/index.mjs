import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { getContext, onShutdown } from '@netlify/server';

process.env.NETLIFY_SERVER = '1';
process.env.TUBEBATCH_BIN_DIR = path.join(import.meta.dirname, 'bin');

const require = createRequire(import.meta.url);
const { createApp } = require('../../src/app.js');
const downloadManager = require('../../src/downloadManager.js');

const app = createApp({
  serveStatic: false,
  getWaitUntil: () => {
    try {
      return getContext().waitUntil;
    } catch {
      return null;
    }
  },
});

onShutdown(async ({ drained }) => {
  downloadManager.shutdown();
  await drained;
});

export const config = {
  path: '/api/*',
  includedFiles: ['./bin/**'],
};

export default http.createServer(app);
