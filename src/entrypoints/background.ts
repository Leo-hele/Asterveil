import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import '../platform/polyfills';
import { isFirefox } from '../platform/browser-support';
import { createAvatarRuleService } from '../background/avatar-rules';
import {
  codeEditorLayoutTarget,
  refreshNativeCodeEditorLayout,
  refreshNativeCodeEditorLayoutFirefox,
} from '../background/code-editor-layout';
import { createEditionPriority } from '../background/edition-priority';
import { fetchExportImage } from '../background/export-image';
import { observeImageRedirects } from '../background/image-redirects';
import { createNavigationRegistration } from '../background/navigation-registration';
import { isSettingsSender } from '../background/settings-sender';
import { createSettingsService } from '../background/settings-service';
import { createSubmitterService } from '../background/submitter-service';
import { createUpdaterService } from '../background/updater-service';
import { createUserNameCache } from '../background/user-name-cache';
import { localSettings, watchSettings } from '../platform/settings-repository';
import { isCodeEditorLayoutRequest } from '../shared/code-editor';
import { pdfEnabled } from '../shared/edition';
import { editionCheckMessage } from '../shared/edition-coordination';
import {
  type ExportImageAccessResponse,
  type ExportImageResponse,
  imagePermissionOrigin,
  isExportImageAccessRequest,
  isExportImageRequest,
} from '../shared/export-image';
import { isSettingsRequest, type SettingsResponse } from '../shared/protocol';
import { isUpdateRequest } from '../shared/updater';
import { isUserNameCacheRequest, userNameCacheKey } from '../shared/user-name-cache';
import {
  decryptOfficialUserNames,
  officialUserNameDatabaseRevision,
  userNameEntryDatabase,
} from '../shared/user-name-database';
import { isSubmitterRequest } from '../submitter/model';

export default defineBackground(() => {
  const checkEdition = pdfEnabled ? undefined : createEditionPriority();
  const ready = checkEdition ? checkEdition().catch(() => false) : Promise.resolve(true);
  const applyAvatarRules = createAvatarRuleService();
  const registerNavigation = createNavigationRegistration();
  const applySettings: typeof applyAvatarRules = async (settings) => {
    if (await ready) await Promise.all([applyAvatarRules(settings), registerNavigation(settings)]);
  };
  const reportRuleError = (error: unknown) =>
    console.error('[Asterveil] Browser settings unavailable', error);
  let settingsChanges = 0;
  watchSettings((settings) => {
    settingsChanges++;
    void applySettings(settings).catch(reportRuleError);
  }, reportRuleError);
  const initialChanges = settingsChanges;
  void localSettings
    .read()
    .then((settings) => {
      if (settingsChanges === initialChanges) return applySettings(settings);
    })
    .catch(reportRuleError);
  const handle = createSettingsService(
    {
      read: localSettings.read,
      async write(settings) {
        settingsChanges++;
        try {
          await applySettings(settings);
          await localSettings.write(settings);
        } catch (error) {
          await applySettings(await localSettings.read());
          throw error;
        }
      },
    },
    async (command) => {
      if (command.type !== 'settings.user-names.import' || !command.officialPassword)
        throw new Error('请先解锁官方数据源');
      return userNameEntryDatabase(await decryptOfficialUserNames(command.officialPassword));
    },
  );
  const submitter = createSubmitterService();
  let activeSubmissions = 0;
  const updater = createUpdaterService(() => activeSubmissions > 0);
  const popupUrl = browser.runtime.getURL('/popup.html');
  const sessionArea = (
    browser.storage as typeof browser.storage & {
      session?: {
        get(key: string): Promise<Record<string, unknown>>;
        set(items: Record<string, unknown>): Promise<void>;
      };
    }
  ).session;
  const memorySession = new Map<string, unknown>();
  const sessionStore =
    sessionArea ??
    ({
      async get(key: string) {
        return memorySession.has(key) ? { [key]: memorySession.get(key) } : {};
      },
      async set(items: Record<string, unknown>) {
        for (const [key, value] of Object.entries(items)) memorySession.set(key, value);
      },
    } as const);
  const nameCache = createUserNameCache(
    {
      read: async () => (await sessionStore.get(userNameCacheKey))[userNameCacheKey],
      write: (state) => sessionStore.set({ [userNameCacheKey]: state }),
    },
    `${browser.runtime.getManifest().version}:${officialUserNameDatabaseRevision}`,
    (client, notice) => {
      // Firefox has no documentId addressing; a plain tab message reaches the
      // top-frame content script that registered this document.
      const sent = isFirefox
        ? browser.tabs.sendMessage(client.tabId, notice)
        : browser.tabs.sendMessage(client.tabId, notice, { documentId: client.documentId });
      void sent.catch(() => undefined);
    },
  );

  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (isUserNameCacheRequest(message)) {
      const documentId =
        sender.documentId ??
        (isFirefox && sender.tab?.id !== undefined
          ? `tab:${sender.tab.id}:${sender.frameId ?? 0}`
          : undefined);
      if (!isSettingsSender(sender, browser.runtime.id) || !documentId || sender.tab?.id === undefined)
        return false;
      void nameCache(message, {
        origin: new URL(sender.url ?? '').origin,
        documentId,
        tabId: sender.tab.id,
      }).then(sendResponse, () =>
        sendResponse({ ok: false, error: '会话缓存暂不可用', clearCache: false }),
      );
      return true;
    }
    if (isCodeEditorLayoutRequest(message)) {
      const target = codeEditorLayoutTarget(sender, browser.runtime.id);
      if (!target) return false;
      const scripting = browser.scripting as typeof browser.scripting | undefined;
      if (scripting?.executeScript) {
        void scripting
          .executeScript({
            target: target.documentIds
              ? { tabId: target.tabId, documentIds: target.documentIds }
              : { tabId: target.tabId },
            world: 'MAIN',
            func: refreshNativeCodeEditorLayout,
            args: [message.fonts],
          })
          .then(
            (results) => sendResponse({ ok: true, available: results[0]?.result === true }),
            () => sendResponse({ ok: false }),
          );
        return true;
      }
      const executeScript = (
        browser.tabs as typeof browser.tabs & {
          executeScript?: (tabId: number, details: { code: string }) => Promise<unknown[]>;
        }
      ).executeScript;
      if (!executeScript) {
        sendResponse({ ok: false });
        return false;
      }
      // Firefox 79: no scripting API / MAIN world. tabs.executeScript runs in
      // the content-script sandbox; wrappedJSObject reaches the page's Monaco.
      void executeScript(target.tabId, {
        code: `(${refreshNativeCodeEditorLayoutFirefox.toString()})(${JSON.stringify(Boolean(message.fonts))})`,
      }).then(
        (results) => sendResponse({ ok: true, available: results?.[0] === true }),
        () => sendResponse({ ok: false }),
      );
      return true;
    }
    if (isExportImageAccessRequest(message)) {
      if (!isSettingsSender(sender, browser.runtime.id)) return false;
      // Request immediately to preserve the editor action's user gesture.
      void browser.permissions
        .request({
          permissions: ['webRequest'],
          origins: [...new Set(message.urls.map(imagePermissionOrigin))],
        })
        .then(
          (granted) =>
            sendResponse(
              granted ? { ok: true } : { ok: false, error: '未获图片来源授权，请授权后重试。' },
            ),
          (error: unknown) => {
            const needsGesture =
              error instanceof Error && /user (?:gesture|activation)/i.test(error.message);
            sendResponse({
              ok: false,
              error: needsGesture ? '请允许访问图片来源。' : '图片授权失败，请重试。',
              needsGesture,
            } satisfies ExportImageAccessResponse);
          },
        );
      return true;
    }
    if (isExportImageRequest(message)) {
      if (!isSettingsSender(sender, browser.runtime.id)) return false;
      void fetchExportImage(
        message.url,
        (origin) => browser.permissions.contains({ origins: [origin] }),
        observeImageRedirects,
      ).then(sendResponse, (error: unknown) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : '图片读取失败，请重试。',
        } satisfies ExportImageResponse),
      );
      return true;
    }
    if (isUpdateRequest(message)) {
      if (!isSettingsSender(sender, browser.runtime.id)) return false;
      void updater(message).then(
        (state) => sendResponse({ ok: true, state }),
        () => sendResponse({ ok: false, error: '无法读取更新状态' }),
      );
      return true;
    }
    if (message === editionCheckMessage) {
      if (!isSettingsSender(sender, browser.runtime.id)) return false;
      void (checkEdition ? checkEdition() : ready).then(sendResponse, () => sendResponse(false));
      return true;
    }
    if (isSubmitterRequest(message)) {
      if (sender.id !== browser.runtime.id || sender.url !== popupUrl || sender.tab) return false;
      activeSubmissions++;
      void submitter(message)
        .then(sendResponse)
        .finally(() => {
          activeSubmissions--;
        });
      return true;
    }
    if (!isSettingsRequest(message)) return false;
    if (!isSettingsSender(sender, browser.runtime.id)) return false;

    void handle(message).then(
      (settings) => sendResponse({ ok: true, settings } satisfies SettingsResponse),
      (error: unknown) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : '设置操作失败。',
        } satisfies SettingsResponse),
    );
    return true;
  });
});
