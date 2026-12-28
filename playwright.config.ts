import fs from 'node:fs'
import path from 'node:path'
import { defineConfig, chromium } from '@playwright/test'

const isLiveMode = process.env.PLAYWRIGHT_MODE === 'live'
const isolatedPort = Number(process.env.PLAYWRIGHT_PORT || 4173)
const isolatedBaseUrl = `http://127.0.0.1:${isolatedPort}`
const liveBaseUrl = (process.env.E2E_BASE_URL || '').trim().replace(/\/+$/, '')

// Synthetic non-production values injected ONLY into the isolated Playwright Vite server
// so the real Supabase client boots cleanly while Playwright intercepts all network traffic.
const ISOLATED_SUPABASE_URL = 'https://e2e-isolated.supabase.local'
// Unsigned synthetic anon-role JWT (never a real credential).
const ISOLATED_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJuZXhhY2xpbmlxLWUyZS1pc29sYXRlZCIsInJvbGUiOiJhbm9uIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjE5OTk5OTk5OTl9.isolated-local-test-only'

function resolveChromiumExecutablePath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  }
  const managedPath = chromium.executablePath()
  if (managedPath && fs.existsSync(managedPath)) {
    return undefined
  }
  const containerShell = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell'
  if (fs.existsSync(containerShell)) {
    return containerShell
  }
  return undefined
}

const resolvedExecutablePath = resolveChromiumExecutablePath()

export default defineConfig({
  testDir: path.join(__dirname, 'tests', 'e2e'),
  fullyParallel: !isLiveMode,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: isLiveMode ? 1 : 2,
  timeout: isLiveMode ? 120_000 : 45_000,
  expect: {
    timeout: isLiveMode ? 15_000 : 10_000,
  },
  outputDir: 'test-results',
  reporter: isLiveMode
    ? [['line']]
    : [
        ['list'],
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
      ],
  use: {
    baseURL: isLiveMode ? liveBaseUrl || undefined : isolatedBaseUrl,
    storageState: undefined,
    acceptDownloads: true,
    // Keep live traces, screenshots, videos, and failure attachments off so real credentials, tokens, or signed URLs are never persisted.
    trace: isLiveMode ? 'off' : 'retain-on-failure',
    screenshot: isLiveMode ? 'off' : 'only-on-failure',
    video: 'off',
    actionTimeout: 12_000,
    navigationTimeout: 20_000,
    launchOptions: {
      executablePath: resolvedExecutablePath,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    },
  },
  webServer: isLiveMode
    ? undefined
    : [
        {
          command: `npx vite --port ${isolatedPort} --strictPort --host 127.0.0.1`,
          cwd: path.join(__dirname, 'frontend'),
          url: isolatedBaseUrl,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_SUPABASE_URL: ISOLATED_SUPABASE_URL,
            VITE_SUPABASE_ANON_KEY: ISOLATED_SUPABASE_ANON_KEY,
            VITE_SUPABASE_GOOGLE_ENABLED: 'false',
            VITE_NODE_API_URL: '',
          },
        },
        {
          command: `npx vite --port ${isolatedPort + 1} --strictPort --host 127.0.0.1`,
          cwd: path.join(__dirname, 'frontend'),
          url: `http://127.0.0.1:${isolatedPort + 1}`,
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            ...process.env,
            VITE_SUPABASE_URL: ISOLATED_SUPABASE_URL,
            VITE_SUPABASE_ANON_KEY: ISOLATED_SUPABASE_ANON_KEY,
            VITE_SUPABASE_GOOGLE_ENABLED: 'false',
            VITE_NODE_API_URL: 'https://e2e-node-api.local/api',
          },
        },
      ],
  projects: [
    {
      name: 'chromium-desktop',
      testMatch: /isolated\/.*\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'chromium-mobile',
      testMatch: /isolated\/mobile-and-landing\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: 'live-chromium',
      testMatch: /live\/.*\.spec\.ts/,
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
})
