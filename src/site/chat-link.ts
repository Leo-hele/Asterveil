import type { Scope } from '../core/scope';

const originalHref = '/7fa4-chat';
const chatHref = '/chat/';

/**
 * 7FA4 用户菜单里的 7FA4chat 指向了新的 /7fa4-chat；在它后面补一个 Asterveil Chat，
 * 点击回到旧版 /chat/（由自建聊天器接管）。原菜单项保持不动。
 */
export function enhanceUserMenuWithChatLink(scope: Scope): void {
  const dropdown = document.querySelector('#user-dropdown');
  if (!dropdown) return;
  if (dropdown.querySelector('[data-asterveil-chat-link]')) return;
  const original =
    dropdown.querySelector<HTMLAnchorElement>(`a[href="${originalHref}"]`) ??
    dropdown.querySelector<HTMLAnchorElement>(`a[href="${originalHref}/"]`);
  if (!original) return;
  const link = document.createElement('a');
  link.className = 'item';
  link.href = chatHref;
  link.dataset.asterveilChatLink = '';
  link.title = 'Asterveil 自建聊天器';
  const icon = document.createElement('i');
  icon.className = 'icon comments';
  link.append(icon, 'Asterveil Chat');
  original.after(link);
  scope.defer(() => {
    link.remove();
  });
}
