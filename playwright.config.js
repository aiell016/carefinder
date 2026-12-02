import { defineConfig } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const baseURL = 'http://127.0.0.1:3177'
// A fresh database is selected by the runner, never the configured application database.
process.env.CAREFINDER_BROWSER_DB ||= 'carefinder_e2e_' + randomUUID().replaceAll('-', '')
export default defineConfig({
  testDir: './tests/browser', workers: 1, globalTeardown: './tests/browser/teardown.js',
  use: { baseURL, browserName: 'chromium', launchOptions: { executablePath: process.env.CHROMIUM_PATH } },
  webServer: { command: 'npm start', url: baseURL + '/api/health', timeout: 60000,
    env: { HOST: '127.0.0.1', PORT: '3177', NODE_ENV: 'test', MONGODB_DB: process.env.CAREFINDER_BROWSER_DB } }
})
