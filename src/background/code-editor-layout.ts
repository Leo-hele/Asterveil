import { isFirefox } from '../platform/browser-support';
import { appearancePage } from '../site/appearance';
import { isSettingsSender } from './settings-sender';

export function codeEditorLayoutTarget(
  sender: Parameters<typeof isSettingsSender>[0] & { documentId?: string | undefined },
  extensionId: string,
): { tabId: number; documentIds?: string[] } | undefined {
  const tabId = sender.tab?.id;
  if (
    tabId === undefined ||
    !isSettingsSender(sender, extensionId) ||
    (!sender.documentId && !isFirefox) ||
    appearancePage(new URL(sender.url ?? '')) !== 'problem'
  )
    return;
  return { tabId, ...(sender.documentId ? { documentIds: [sender.documentId] } : {}) };
}

// Serialized into the page's MAIN world. Keep this function independent of extension state.
export function refreshNativeCodeEditorLayout(fonts: boolean): boolean {
  const root = document.querySelector('#submit_code #editor');
  if (!root?.querySelector('.monaco-editor')) return false;
  const page = window as Window & {
    monaco?: { editor?: { remeasureFonts?: () => void } };
    editor?: { getDomNode?: () => HTMLElement | null; layout?: () => void };
  };
  const editor = page.editor;
  const node = editor?.getDomNode?.();
  if (!node || !root.contains(node) || typeof editor?.layout !== 'function') return false;
  if (fonts) page.monaco?.editor?.remeasureFonts?.();
  editor.layout();
  return true;
}

// Firefox counterpart: runs in the content-script sandbox via tabs.executeScript
// and reaches the page globals through wrappedJSObject (Firefox 79 has no MAIN
// world injection). Keep self-contained: it is stringified into `code`.
export function refreshNativeCodeEditorLayoutFirefox(fonts: boolean): boolean {
  const root = document.querySelector('#submit_code #editor');
  if (!root?.querySelector('.monaco-editor')) return false;
  const wrapped = (window as Window & { wrappedJSObject?: unknown }).wrappedJSObject;
  const page = (wrapped ?? window) as Window & {
    monaco?: { editor?: { remeasureFonts?: () => void } };
    editor?: { getDomNode?: () => HTMLElement | null; layout?: () => void };
  };
  const editor = page.editor;
  const node = editor?.getDomNode?.();
  if (!node || !root.contains(node) || typeof editor?.layout !== 'function') return false;
  if (fonts) page.monaco?.editor?.remeasureFonts?.();
  editor.layout();
  return true;
}
