// SPDX-License-Identifier: GPL-3.0-or-later
const { defineConfig, devices } = require('@playwright/test');
const path = require('path');

// Target the test-flavor Chromium extension (built via `node build.js --test`).
// This flavor includes a placeholder MV3 service worker so tests can resolve
// the extension ID via context.serviceWorkers(). Production dist/chromium/
// is untouched.
const CHROMIUM_EXTENSION_PATH = path.join(__dirname, 'dist', 'chromium-test');

module.exports = defineConfig({
  testDir: './tests',

  // Snapshot ignored apps before the run; un-ignore exactly the diff after.
  // Keeps the test account clean of games the suite ignores. See tests/_cleanup.js.
  globalSetup: require.resolve('./tests/global-setup.js'),
  globalTeardown: require.resolve('./tests/global-teardown.js'),

  // Timeout for each test (30 seconds)
  timeout: 30 * 1000,
  
  expect: {
    timeout: 5000
  },

  // Run tests sequentially to avoid conflicting login states.
  // One worker = one headed browser window at a time. Extensions are heavy in
  // headed mode; more workers race for CPU and the service-worker handshake
  // (context.waitForEvent('serviceworker')) starts timing out.
  fullyParallel: false,
  workers: 1,

  // Console list, plus a per-test progress log on disk (tests/_progress-reporter.js):
  // the terminal record dies with an interrupted run, and every built-in file
  // reporter writes only at the end, which an interrupted run never reaches.
  reporter: [['list'], ['./tests/_progress-reporter.js']],

  use: {
    // Headed for the projects that launch through this config, the login setup
    // above all. The Chromium extension runs go through tests/_fixtures.js,
    // which launches them with no window (ILAP_HEADED=1 shows them).
    headless: false,
    
    // Take a screenshot if test fails
    screenshot: 'only-on-failure',
    
    // Base URL for Steam
    baseURL: 'https://store.steampowered.com',
    
    // Collect trace when retrying the failed test
    trace: 'on-first-retry',
  },

  projects: [
    {
      // Steam markup canary: the only project that runs on a bare CI runner.
      // No extension, no login, no writes — it opens the public store surfaces
      // and checks the selectors the content scripts depend on are still there.
      // Headless because nothing here needs a real extension host, and retried
      // because every assertion is one live page load away from a network hiccup.
      name: 'canary',
      testMatch: /canary[\\/].*\.spec\.js/,
      timeout: 60 * 1000,
      retries: 2,
      use: {
        ...devices['Desktop Chrome'],
        headless: true,
      },
    },
    {
      // Manual Steam login. Only run via `npm run test:auth` (--project=setup).
      // Kept out of the default run so `npm test` never blocks waiting for login.
      name: 'setup',
      testMatch: /auth\.setup\.spec\.js/,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
            args: [
                `--disable-extensions-except=${CHROMIUM_EXTENSION_PATH}`,
                `--load-extension=${CHROMIUM_EXTENSION_PATH}`
            ],
        }
      },
    },
    {
      name: 'chromium',
      // The canary is excluded here as well as by its own testMatch: it needs no
      // extension and no session, so running it inside the headed extension
      // project would only make it slower and flakier than it has to be.
      testIgnore: /auth\.setup\.spec\.js|canary[\\/]|slow-machine[\\/]/,
      // 75 s, over the 30 s default, because the heaviest Manual-Ignore specs
      // spend their budget in three sequential live waits, not one: a storefront
      // widget hydrating (15 s), the deferred swipe reaching its POST
      // (DRAIN_TIMEOUT), then the badge rendering (DRAIN_TIMEOUT again). At the
      // default those add up past the per-test limit, so DRAIN_TIMEOUT was never
      // reachable in full — the test died on the global lid first, and raising
      // the one without the other would have changed nothing. Costs a green run
      // nothing (every wait exits on its condition); it only lets a slow machine
      // or a slow connection finish instead of reporting a product bug.
      timeout: 75 * 1000,
      use: {
        ...devices['Desktop Chrome'],
        // Chrome-specific args to load the unpacked extension
        launchOptions: {
            args: [
                `--disable-extensions-except=${CHROMIUM_EXTENSION_PATH}`,
                `--load-extension=${CHROMIUM_EXTENSION_PATH}`
            ],
        }
      },
    },
    {
      // The popup specs that never open a Steam page (a11y answers its one
      // store page from a route) and need no session, so a CI runner can run
      // them after `node build.js --test`: the toolbar panel's AI tab,
      // settings, built-in lists, languages and accessibility. Left out on
      // purpose: motion, popup-height and tooltips measure frame timing and
      // Windows font metrics, which a Linux runner does not have.
      // `npm run test:ui-offline`.
      name: 'ui-offline',
      testMatch: /popup[\\/](ai-tab|settings|presets|language|a11y)\.spec\.js/,
      timeout: 75 * 1000,
      retries: 1,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // The extension with the CPU slowed six times, functions checked and no
      // time measured. Before a release, by hand: `npm run test:slow`. Generous
      // limits, since waiting is the point, and no retries, since a test green
      // only on its second try is what this suite looks for.
      name: 'slow-machine',
      testMatch: /slow-machine[\\/].*\.spec\.js/,
      timeout: 240 * 1000,
      expect: { timeout: 30 * 1000 },
      use: { ...devices['Desktop Chrome'], navigationTimeout: 120 * 1000 },
    },
    {
      // Firefox runs the browser-driven suites that operate on store pages. The
      // extension is loaded per-context by tests/_firefox.js (RDP
      // installTemporaryAddon) — there are no launch args to pass here.
      // Excluded:
      //  - auth setup (login is captured once, under Chromium);
      //  - the Node unit specs (vm-based, browser-independent — they already
      //    run in the chromium project: *.unit.spec.js, all of cross-cutting/,
      //    and explore-queue/decision-matrix.spec.js);
      //  - anything that navigates to the moz-extension popup page: Firefox
      //    blocks top-level navigation to privileged extension pages, so the
      //    whole popup/ suite and manual-ignore/popup-history are Chromium-only.
      //    The same popup UI is exercised on-page by the widget suite.
      //  - everything else runs: Firefox drains the curator queue with the same
      //    content-script drainer these suites exercise.
      name: 'firefox',
      // Headed Firefox launches heavier than Chromium and each context also
      // installs the add-on over RDP and warms a bridge tab, so setup plus a
      // slow store page can brush past the default 30 s. Give it more room.
      // 90 s, not 60: on a full run three of the four flaky tests died on this
      // limit rather than on an assertion — including one in a beforeEach, where
      // the per-test context launch alone ate the budget.
      // 110 s, not 90, for the same reason one step further out: the fixture now
      // raises the tab under test back to the front (tests/_fixtures.js), so its
      // store page actually renders instead of idling as a background tab.
      // Measured across a full run that cost a median of +1.4 s per test — cheap,
      // except at the tail, where three tests went from green to dying on the
      // limit itself ("Target page… has been closed", not an assertion).
      timeout: 110 * 1000,
      // Synthetic mouse-gesture timing and the per-context add-on install get
      // flaky under a long headed run's CPU contention — tests solid in
      // isolation intermittently miss, and the Manual-Ignore swipe/Ctrl+Click
      // suite is especially gesture-heavy (Firefox also emits contextmenu at
      // mousedown, mid-gesture). The boot-render and DQ-panel flakiness that
      // used to justify these is gone (it was the content-script bootstrap race,
      // see src/manual-ignore/main.js), but BOTH retries still earn their keep:
      // on a full run the widget pin-hover test needed retry #2 to land.
      retries: 2,
      testIgnore: [
        /auth\.setup\.spec\.js/,
        // The canary asserts Steam's markup, not our rendering of it — one
        // engine is enough, and it has its own project.
        /canary[\\/]/,
        // Slowed over CDP, which Firefox does not have.
        /slow-machine[\\/]/,
        /\.unit\.spec\.js$/,
        /cross-cutting[\\/]/,
        /decision-matrix\.spec\.js/,
        /popup[\\/]/,
        /popup-history\.spec\.js/,
      ],
      use: {
        ...devices['Desktop Firefox'],
      },
    },
  ],
});