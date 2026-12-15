import { browser } from 'wxt/browser';
import type { Settings } from '../shared/settings';

export function createAvatarRuleService() {
  let queue: Promise<unknown> = Promise.resolve();
  let currentEnabled: boolean | undefined;
  const dnr = (
    browser as typeof browser & {
      declarativeNetRequest?: typeof browser.declarativeNetRequest;
    }
  ).declarativeNetRequest;
  // Firefox 79 has no declarativeNetRequest; avatars are still replaced in the
  // DOM by the content script (site/avatars.ts), only the early request block
  // is skipped there.
  if (!dnr?.getEnabledRulesets || !dnr.updateEnabledRulesets) {
    return async () => {};
  }
  return (settings: Settings) => {
    const enabled = settings.enabled && settings.modules['local-avatars'];
    const result = queue.then(async () => {
      if (currentEnabled === undefined) {
        const current = await dnr.getEnabledRulesets();
        currentEnabled = current.includes('gravatar');
      }
      if (currentEnabled === enabled) return;
      await dnr.updateEnabledRulesets({
        enableRulesetIds: enabled ? ['gravatar'] : [],
        disableRulesetIds: enabled ? [] : ['gravatar'],
      });
      currentEnabled = enabled;
    });
    queue = result.catch(() => {
      currentEnabled = undefined;
    });
    return result;
  };
}
