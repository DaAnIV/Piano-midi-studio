import { defineConfig } from '@playwright/test';
import { env } from 'node:process';

const baseURL = 'http://127.0.0.1:4180/Piano-midi-studio/';

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  workers: env.CI ? 2 : 3,
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
    launchOptions: { executablePath: env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } },
    { name: 'tablet', use: { viewport: { width: 1024, height: 768 }, isMobile: true, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1440, height: 940 } } },
  ],
  webServer: {
    command: 'bun run preview --host 127.0.0.1 --port 4180 --strictPort --bypass-lock --base /Piano-midi-studio/',
    url: baseURL,
    reuseExistingServer: !env.CI,
  },
});
