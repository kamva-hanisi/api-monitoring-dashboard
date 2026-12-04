import { defineConfig } from '@playwright/test';
const apiURL = 'http://localhost:4400';
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
export default defineConfig({
  testDir: './e2e', timeout: 60000, workers: 1,
  expect: { timeout: 15000 },
  use: { baseURL: 'http://localhost:5174', trace: 'retain-on-failure', launchOptions: { executablePath } },
  webServer: [
    { command: 'node dist/server.js', cwd: '../api', url: `${apiURL}/api/ready`, env: { PORT: '4400', HOST: '127.0.0.1', WEB_ORIGIN: 'http://localhost:5174', MONITOR_WORKER: 'false', NODE_ENV: 'test' }, reuseExistingServer: false, timeout: 120000 },
    { command: 'npm run dev -- --port 5174 --strictPort', url: 'http://localhost:5174', env: { VITE_API_URL: apiURL }, reuseExistingServer: false, timeout: 120000 },
  ],
});
