const globalBrowser = (
  globalThis as {
    browser?: { runtime?: { getBrowserInfo?: unknown } };
  }
).browser;

/** Firefox (any version) exposes getBrowserInfo; Chromium does not. */
export const isFirefox = typeof globalBrowser?.runtime?.getBrowserInfo === 'function';
