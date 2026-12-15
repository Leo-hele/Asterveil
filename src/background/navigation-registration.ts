import { browser } from 'wxt/browser';
import type { Settings } from '../shared/settings';
import { contentMatches } from '../site/target';

interface FirefoxRegisteredScript {
  unregister(): Promise<void>;
}
interface FirefoxContentScripts {
  register(options: {
    matches: string[];
    js: { file: string }[];
    runAt?: string;
  }): Promise<FirefoxRegisteredScript>;
}

// A fast destination can paint before storage or the edition check answers.
// Persist the opt-in so Chrome runs it synchronously on the next document.
export function createNavigationRegistration() {
  const id = 'asterveil-navigation-progress';
  let enabled: boolean | undefined;
  let firefoxScript: FirefoxRegisteredScript | undefined;
  let queue = Promise.resolve();
  return (settings: Settings) => {
    const requested = settings.enabled && settings.modules['navigation-progress'];
    const update = queue.then(async () => {
      const scripting = browser.scripting as
        | (typeof browser.scripting & {
            getRegisteredContentScripts?: typeof browser.scripting.getRegisteredContentScripts;
            registerContentScripts?: typeof browser.scripting.registerContentScripts;
            unregisterContentScripts?: typeof browser.scripting.unregisterContentScripts;
          })
        | undefined;
      if (scripting?.getRegisteredContentScripts && scripting.registerContentScripts) {
        if (enabled === undefined)
          enabled = (await scripting.getRegisteredContentScripts({ ids: [id] })).length > 0;
        if (enabled === requested) return;
        if (requested)
          await scripting.registerContentScripts([
            {
              id,
              matches: contentMatches,
              js: ['navigation-start.js'],
              runAt: 'document_start',
            },
          ]);
        else await scripting.unregisterContentScripts?.({ ids: [id] });
        enabled = requested;
        return;
      }
      // Firefox 79 has no scripting.registerContentScripts; Firefox's own
      // contentScripts.register API covers the same document_start opt-in.
      const contentScripts = (
        browser as typeof browser & { contentScripts?: FirefoxContentScripts }
      ).contentScripts;
      if (!contentScripts) return;
      if (enabled === undefined) enabled = firefoxScript !== undefined;
      if (enabled === requested) return;
      if (requested)
        firefoxScript = await contentScripts.register({
          matches: contentMatches,
          js: [{ file: 'navigation-start.js' }],
          runAt: 'document_start',
        });
      else {
        await firefoxScript?.unregister();
        firefoxScript = undefined;
      }
      enabled = requested;
    });
    queue = update.catch(() => {
      enabled = undefined;
    });
    return update;
  };
}
