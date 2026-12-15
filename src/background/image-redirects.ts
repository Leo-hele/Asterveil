import { type Browser, browser } from 'wxt/browser';

type RedirectDetails = Browser.webRequest.OnBeforeRedirectDetails & {
  originUrl?: string;
  documentUrl?: string;
};

export async function observeImageRedirects(
  url: string,
  onRedirect: (url: string) => void,
): Promise<() => void> {
  if (!(await browser.permissions.contains({ permissions: ['webRequest'] }))) return () => {};
  const urls = new Set([url.split('#')[0]]);
  const ownOrigins = new Set([
    `chrome-extension://${browser.runtime.id}`,
    `moz-extension://${browser.runtime.id}`,
  ]);
  const runtimeUrl =
    typeof browser.runtime.getURL === 'function' ? browser.runtime.getURL('') : undefined;
  if (runtimeUrl) ownOrigins.add(runtimeUrl.replace(/\/$/, ''));
  const fromExtension = (details: RedirectDetails) =>
    [details.initiator, details.originUrl, details.documentUrl].some(
      (value) =>
        typeof value === 'string' &&
        [...ownOrigins].some((origin) => value === origin || value.startsWith(`${origin}/`)),
    );
  const listener = (details: RedirectDetails) => {
    if (details.tabId !== -1 || !fromExtension(details) || !urls.has(details.url)) return;
    urls.add(details.redirectUrl.split('#')[0]);
    onRedirect(details.redirectUrl);
  };
  browser.webRequest.onBeforeRedirect.addListener(listener, {
    urls: ['http://*/*', 'https://*/*'],
    types: ['xmlhttprequest'],
  });
  return () => browser.webRequest.onBeforeRedirect.removeListener(listener);
}
