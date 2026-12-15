import { fontCss, layoutCss } from 'virtual:homework-katex';
import type { Scope } from '../core/scope';
import type { ChatApi } from '../features/chat/api';
import { createChatApi } from '../features/chat/api';
import type {
  ChatConversation,
  ChatLimits,
  ChatMessage,
  ChatScope,
  ChatToken,
  GroupAction,
  GroupExtra,
} from '../features/chat/model';
import {
  filterConversations,
  formatTime,
  mergeMessages,
  parseMessageBody,
} from '../features/chat/model';
import { renderMarkdown } from '../features/homework/markdown';
import markdownCss from '../features/homework/markdown.css?inline';
import { realNames } from '../features/real-names/users';
import css from './chat-app.css?inline';

const refreshInterval = 5_000;
const draftStoreKey = 'asterveil:chat:drafts';
const longMessage = 20_000;

interface ChatState {
  conversations: ChatConversation[];
  byKey: Map<string, ChatConversation>;
  activeKey: string;
  messages: Map<string, readonly ChatMessage[]>;
  hasOlder: Map<string, boolean>;
  drafts: Record<string, string>;
  selfId: number;
  limits: ChatLimits;
  token: ChatToken;
  scope: ChatScope;
  query: string;
  loading: boolean;
  groupPanel: boolean;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function storedName(id: number): string | undefined {
  return realNames[String(id)]?.name;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withRealNames(conversations: readonly ChatConversation[]): ChatConversation[] {
  return conversations.map((conversation) => ({
    ...conversation,
    name:
      conversation.type === 'user'
        ? (storedName(conversation.id) ?? conversation.name)
        : conversation.name,
    members: conversation.members.map((member) => ({
      ...member,
      name: storedName(member.id) ?? member.name,
    })),
  }));
}

function messageSignature(messages: readonly ChatMessage[]): string {
  const last = messages[messages.length - 1];
  const pending = messages.filter((message) => message.sendState).map((message) => message.id);
  return `${messages.length}:${last?.id ?? ''}:${pending.join(',')}`;
}

function nearBottom(container: HTMLElement): boolean {
  return container.scrollHeight - container.scrollTop - container.clientHeight < 80;
}

export function mountChatPage(scope: Scope): void {
  const original = [
    '#chat-app',
    '.chat-app',
    '[data-chat-app]',
    'chat-app',
    // 新版 7FA4 Chat 网页版（/7fa4-chat/web/）是挂在 #app 上的独立前端
    '#app',
  ]
    .map((selector) => document.querySelector<HTMLElement>(selector))
    .find((element): element is HTMLElement => element !== null);
  if (scope.signal.aborted) return;
  if (!original) {
    console.warn('Asterveil: 未找到聊天器挂载点，/chat 或 /7fa4-chat 页面结构可能已更改。');
    return;
  }

  const api: ChatApi = createChatApi();
  const state: ChatState = {
    conversations: [],
    byKey: new Map(),
    activeKey: '',
    messages: new Map(),
    hasOlder: new Map(),
    drafts: {},
    selfId: Number.NaN,
    limits: { count: 20, length: Number.POSITIVE_INFINITY, recover: null },
    token: {},
    scope: 'all',
    query: '',
    loading: false,
    groupPanel: false,
  };

  const host = document.createElement('section');
  host.dataset.asterveilChat = '';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = element('style');
  style.textContent = `${layoutCss}\n${markdownCss}\n${css}`;
  const shell = buildShell();
  shadow.append(style, shell);
  const previousDisplay = original.style.display;
  original.style.display = 'none';
  original.before(host);

  const fonts = element('style');
  fonts.dataset.asterveil = 'chat-fonts';
  fonts.textContent = fontCss;
  document.head.append(fonts);

  const get = <T extends Element>(selector: string) => shell.querySelector<T>(selector) as T;
  const conversationsEl = get<HTMLElement>('.conversations');
  const emptyEl = get<HTMLElement>('.empty');
  const titleEl = get<HTMLElement>('.title');
  const metaEl = get<HTMLElement>('.meta');
  const statusEl = get<HTMLElement>('.status');
  const messagesEl = get<HTMLElement>('.messages');
  const inputEl = get<HTMLTextAreaElement>('.input');
  const counterEl = get<HTMLElement>('.counter');
  const tokenEl = get<HTMLElement>('.token');
  const sendEl = get<HTMLButtonElement>('.send');
  const searchEl = get<HTMLInputElement>('.search');
  const tabsEl = get<HTMLElement>('.tabs');
  const groupButton = get<HTMLButtonElement>('[data-action="group"]');
  const groupPanelEl = get<HTMLElement>('.group-panel');
  const groupTitleEl = get<HTMLElement>('.group-title');
  const groupMembersEl = get<HTMLElement>('.group-members');
  const groupActionsEl = get<HTMLElement>('.group-actions');

  let frame = 0;
  let draftTimer = 0;
  let timer = 0;
  let disposed = false;

  const current = (): ChatConversation | undefined =>
    state.activeKey ? state.byKey.get(state.activeKey) : undefined;

  function setStatus(text: string, level: 'info' | 'success' | 'error' = 'info'): void {
    statusEl.textContent = text;
    statusEl.dataset.level = level;
  }

  function draftKey(): string {
    return `${draftStoreKey}:${Number.isFinite(state.selfId) && state.selfId > 0 ? `u${state.selfId}` : 'anonymous'}`;
  }

  function loadDrafts(): void {
    try {
      const raw = localStorage.getItem(draftKey());
      const parsed: unknown = raw ? JSON.parse(raw) : {};
      state.drafts = {};
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (typeof value === 'string' && value) state.drafts[key] = value.slice(0, 200_000);
        }
      }
    } catch {
      state.drafts = {};
    }
  }

  function persistDrafts(): void {
    try {
      localStorage.setItem(draftKey(), JSON.stringify(state.drafts));
    } catch {
      // Drafts are best effort; a full quota must not break sending.
    }
  }

  function saveDraft(key: string, value: string): void {
    if (!key) return;
    if (value) state.drafts[key] = value.slice(0, 200_000);
    else delete state.drafts[key];
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(persistDrafts, 250);
  }

  function senderName(message: ChatMessage): string {
    if (message.isSelf) return '我';
    const conversation = current();
    if (conversation?.type === 'group') {
      return (
        storedName(message.senderId) ??
        conversation.members.find((member) => member.id === message.senderId)?.name ??
        `用户 ${message.senderId}`
      );
    }
    return conversation?.name ?? storedName(message.senderId) ?? `用户 ${message.senderId}`;
  }

  function patTarget(message: ChatMessage): string {
    if (message.body.targetId === state.selfId) return '我';
    const conversation = current();
    return (
      storedName(message.body.targetId) ??
      conversation?.members.find((member) => member.id === message.body.targetId)?.name ??
      `用户 ${message.body.targetId}`
    );
  }

  function messageSummary(message: ChatMessage): string {
    if (message.body.kind === 'pat') return '[拍了拍]';
    if (message.body.kind === 'vote') {
      const text = message.body.text.replace(/\s+/g, ' ').trim();
      return text ? `[投票] ${text}` : '[投票]';
    }
    return message.content.replace(/\s+/g, ' ').slice(0, 80);
  }

  function messageRow(message: ChatMessage): HTMLElement {
    if (message.body.kind === 'pat') {
      const event = element('div', 'message event');
      event.append(
        element('span', 'event-text', `${senderName(message)} 拍了拍${patTarget(message)}`),
      );
      return event;
    }
    const row = element('div', `message${message.isSelf ? ' self' : ''}`);
    const avatar = element(
      'span',
      'avatar',
      message.isSelf ? '我' : senderName(message).charAt(0) || '?',
    );
    const main = element('div', 'message-main');
    const meta = element('div', 'message-meta');
    meta.append(element('strong', undefined, senderName(message)));
    meta.append(element('span', undefined, formatTime(message.time)));
    if (message.sendState === 'pending') meta.append(element('span', 'state', '发送中'));
    const bubble = element('div', 'bubble');
    if (message.body.kind === 'vote') {
      const card = element('div', 'vote');
      card.append(
        element(
          'div',
          'vote-head',
          message.body.pollId ? `投票 · #${message.body.pollId}` : '投票',
        ),
      );
      if (message.body.text) {
        const paper = element('article', 'paper chat-paper');
        try {
          renderMarkdown(message.body.text, paper, { chat: true });
        } catch {
          paper.textContent = message.body.text;
        }
        card.append(paper);
      }
      if (message.body.picks.length) {
        card.append(element('div', 'vote-picks', `已选：${message.body.picks.join('、')}`));
      }
      bubble.append(card);
    } else {
      const paper = element('article', 'paper chat-paper');
      bubble.append(paper);
      if (message.content.length <= longMessage) {
        try {
          renderMarkdown(message.content, paper, { chat: true });
        } catch {
          paper.textContent = message.content;
        }
      } else {
        paper.textContent = message.content;
      }
    }
    main.append(meta, bubble);
    if (message.sendState === 'failed') {
      row.classList.add('failed');
      const actions = element('div', 'message-actions');
      const retry = element('button', 'ghost', '重发');
      retry.type = 'button';
      retry.dataset.action = 'retry';
      retry.dataset.id = message.localId ?? '';
      const discard = element('button', 'ghost', '移除');
      discard.type = 'button';
      discard.dataset.action = 'discard';
      discard.dataset.id = message.localId ?? '';
      actions.append(retry, discard);
      main.append(actions);
    }
    row.append(avatar, main);
    return row;
  }

  function renderMessages(options: { bottom?: boolean; preserveScroll?: boolean } = {}): void {
    const conversation = current();
    const previousHeight = messagesEl.scrollHeight;
    const previousTop = messagesEl.scrollTop;
    const wasNearBottom = nearBottom(messagesEl);
    messagesEl.replaceChildren();
    if (!conversation) {
      messagesEl.append(element('p', 'empty-thread', '选择一个会话开始聊天'));
      return;
    }
    const messages = state.messages.get(conversation.key) ?? [];
    if (!messages.length) {
      messagesEl.append(element('p', 'empty-thread', '还没有消息，发送第一条试试'));
    } else {
      if (state.hasOlder.get(conversation.key) !== false) {
        const wrap = element('div', 'load-older');
        const button = element('button', 'ghost', '加载更早消息');
        button.type = 'button';
        button.dataset.action = 'older';
        wrap.append(button);
        messagesEl.append(wrap);
      }
      for (const message of messages) messagesEl.append(messageRow(message));
    }
    if (options.bottom || (wasNearBottom && !options.preserveScroll)) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    } else if (options.preserveScroll) {
      messagesEl.scrollTop = Math.max(0, previousTop + messagesEl.scrollHeight - previousHeight);
    }
  }

  function renderConversations(): void {
    conversationsEl.replaceChildren();
    const list = filterConversations(state.conversations, state.scope, state.query);
    for (const conversation of list) {
      const item = element(
        'button',
        `conversation${conversation.key === state.activeKey ? ' is-active' : ''}`,
      );
      item.type = 'button';
      item.dataset.key = conversation.key;
      const avatar = element(
        'span',
        `avatar${conversation.type === 'group' ? ' group' : ''}`,
        conversation.type === 'group' ? '群' : conversation.name.charAt(0) || '?',
      );
      const body = element('span', 'conversation-body');
      const top = element('span', 'conversation-top');
      top.append(element('strong', undefined, conversation.name));
      top.append(element('span', 'kind', conversation.type === 'group' ? '群聊' : '私聊'));
      const latest = state.messages.get(conversation.key)?.at(-1);
      const preview = element(
        'span',
        'conversation-preview',
        latest ? `${latest.isSelf ? '我: ' : ''}${messageSummary(latest)}` : conversation.subtitle,
      );
      body.append(top, preview);
      item.append(avatar, body);
      conversationsEl.append(item);
    }
    emptyEl.hidden = list.length > 0;
    emptyEl.textContent = state.conversations.length
      ? '没有匹配的会话'
      : '暂无会话，请检查登录状态后刷新';
  }

  function renderHeader(): void {
    const conversation = current();
    groupButton.disabled = conversation?.type !== 'group';
    if (!conversation) {
      titleEl.textContent = '请选择会话';
      metaEl.textContent = '同步会话后可开始聊天';
      state.groupPanel = false;
      groupPanelEl.hidden = true;
      return;
    }
    titleEl.textContent = conversation.name;
    const type = conversation.type === 'group' ? '群聊' : '私聊';
    const recover = state.limits.recover !== null ? ` · Token ${state.limits.recover}s 恢复` : '';
    metaEl.textContent = `${type} · ID ${conversation.id}${recover}`;
    if (conversation.type !== 'group') {
      state.groupPanel = false;
      groupPanelEl.hidden = true;
    }
  }

  function roleLabel(role: string): string {
    if (role === 'Owner') return '群主';
    if (role === 'Administrator') return '管理员';
    return '成员';
  }

  function roleRank(role: string): number {
    if (role === 'Owner') return 0;
    if (role === 'Administrator') return 1;
    return 2;
  }

  function actionButton(
    label: string,
    handler: () => void,
    className = 'ghost small',
  ): HTMLButtonElement {
    const button = element('button', className, label);
    button.type = 'button';
    button.addEventListener('click', handler);
    return button;
  }

  function renderGroupPanel(): void {
    const conversation = current();
    if (!conversation || conversation.type !== 'group' || !state.groupPanel) {
      groupPanelEl.hidden = true;
      state.groupPanel = false;
      return;
    }
    groupPanelEl.hidden = false;
    groupTitleEl.textContent = `${conversation.name} · ${conversation.members.length} 人`;
    const self = conversation.members.find((member) => member.id === state.selfId);
    const isOwner = self?.role === 'Owner';
    groupMembersEl.replaceChildren();
    const members = [...conversation.members].sort(
      (a, b) => roleRank(a.role) - roleRank(b.role) || a.name.localeCompare(b.name, 'zh-Hans-CN'),
    );
    if (!members.length) groupMembersEl.append(element('p', 'empty-thread', '暂无成员'));
    for (const member of members) {
      const row = element('div', 'group-member');
      const identity = element('span', 'group-member-identity');
      identity.append(element('strong', undefined, member.name));
      identity.append(element('span', 'role', `${roleLabel(member.role)} · ${member.id}`));
      row.append(identity);
      if (member.id === state.selfId) {
        groupMembersEl.append(row);
        continue;
      }
      const actions = element('span', 'group-member-actions');
      actions.append(
        actionButton('禁言', () => {
          const raw = window.prompt(`禁言 ${member.name} 的秒数（0 解除）`, '600');
          if (raw === null) return;
          const seconds = Number(raw);
          if (!Number.isFinite(seconds) || seconds < 0) return;
          void runGroup('mute_member', { targetId: member.id, seconds });
        }),
      );
      actions.append(
        actionButton(member.role === 'Administrator' ? '取消管理' : '设管理', () => {
          void runGroup(
            member.role === 'Administrator' ? 'del_administrator' : 'add_administrator',
            { targetId: member.id },
          );
        }),
      );
      actions.append(
        actionButton('移除', () => {
          if (!window.confirm(`将 ${member.name} 移出群聊？`)) return;
          void runGroup('del_member', { targetId: member.id });
        }),
      );
      if (isOwner) {
        actions.append(
          actionButton('转让', () => {
            if (!window.confirm(`把群主转让给 ${member.name}？转让后你将成为普通成员。`)) return;
            void runGroup('give_owner', { targetId: member.id });
          }),
        );
      }
      row.append(actions);
      groupMembersEl.append(row);
    }
    groupActionsEl.replaceChildren(
      actionButton('修改群名', () => {
        const raw = window.prompt('新的群名称', conversation.name);
        if (raw === null || !raw.trim() || raw.trim() === conversation.name) return;
        void runGroup('set_title', { title: raw.trim() });
      }),
      actionButton('添加成员', () => {
        const raw = window.prompt('要添加的用户 ID');
        if (raw === null || !/^\d+$/.test(raw.trim())) return;
        void runGroup('add_member', { targetId: Number(raw.trim()) });
      }),
      actionButton('全体禁言', () => {
        const raw = window.prompt('全体禁言的秒数（0 解除）', '600');
        if (raw === null) return;
        const seconds = Number(raw);
        if (!Number.isFinite(seconds) || seconds < 0) return;
        void runGroup('mute_group', { seconds });
      }),
      actionButton('退出群聊', () => {
        if (!window.confirm(`退出「${conversation.name}」？`)) return;
        void leaveGroup();
      }),
    );
    if (isOwner) {
      groupActionsEl.append(
        actionButton('解散群', () => void disbandGroup(), 'ghost small danger'),
      );
    }
  }

  async function runGroup(action: GroupAction, extra: GroupExtra = {}): Promise<boolean> {
    const conversation = current();
    if (!conversation || conversation.type !== 'group') {
      setStatus('请先选择一个群聊', 'error');
      return false;
    }
    try {
      setStatus('正在执行群操作…');
      await api.group(action, conversation.id, extra);
      setStatus('群操作成功', 'success');
      await sync();
      renderGroupPanel();
      return true;
    } catch (error) {
      if (!disposed) setStatus(`群操作失败：${errorText(error)}`, 'error');
      return false;
    }
  }

  async function leaveGroup(): Promise<void> {
    const conversation = current();
    if (!conversation || conversation.type !== 'group') return;
    try {
      await api.group('leave', conversation.id);
      state.groupPanel = false;
      setStatus('已退出群聊', 'success');
      await sync();
    } catch (error) {
      setStatus(`退出失败：${errorText(error)}`, 'error');
    }
  }

  async function disbandGroup(): Promise<void> {
    const conversation = current();
    const self = conversation?.members.find((member) => member.id === state.selfId);
    if (!conversation || conversation.type !== 'group') return;
    if (self?.role !== 'Owner') {
      setStatus('只有群主可以解散群', 'error');
      return;
    }
    const others = conversation.members.filter((member) => member.id !== state.selfId);
    if (
      !window.confirm(
        `解散「${conversation.name}」将移除 ${others.length} 名成员且不可撤销，继续？`,
      )
    ) {
      return;
    }
    try {
      for (const member of others) {
        await api.group('del_member', conversation.id, { targetId: member.id });
      }
      await api.group('leave', conversation.id);
      state.groupPanel = false;
      setStatus('群已解散', 'success');
      await sync();
    } catch (error) {
      setStatus(`解散失败：${errorText(error)}`, 'error');
    }
  }

  async function createGroup(): Promise<void> {
    const raw = window.prompt('新群名称');
    const title = raw?.trim();
    if (!title) return;
    try {
      setStatus('正在创建群聊…');
      await api.group('setup', null, { title });
      setStatus('群聊已创建', 'success');
      await sync();
      const created = state.conversations.find(
        (conversation) => conversation.type === 'group' && conversation.name === title,
      );
      if (created) selectConversation(created.key);
    } catch (error) {
      setStatus(`创建失败：${errorText(error)}`, 'error');
    }
  }

  function renderToken(): void {
    const remain = state.token.remain ?? '--';
    const used = state.token.used;
    tokenEl.textContent = `Token: ${used ?? '--'} 已用 / ${remain} 剩余`;
  }

  function renderComposer(): void {
    const conversation = current();
    inputEl.disabled = !conversation;
    sendEl.disabled = !conversation || !inputEl.value.trim();
    const limit = Number.isFinite(state.limits.length) ? state.limits.length : '--';
    counterEl.textContent = `${inputEl.value.length} / ${limit}`;
    counterEl.classList.toggle(
      'is-overflow',
      Number.isFinite(state.limits.length) && inputEl.value.length > state.limits.length,
    );
  }

  function renderAll(options: { bottom?: boolean } = {}): void {
    renderConversations();
    renderHeader();
    renderMessages(options);
    renderToken();
    renderComposer();
  }

  function selectConversation(key: string): void {
    if (!state.byKey.has(key)) return;
    const previous = current();
    if (previous) saveDraft(previous.key, inputEl.value);
    state.activeKey = key;
    inputEl.value = state.drafts[key] ?? '';
    state.groupPanel = false;
    renderConversations();
    renderHeader();
    renderGroupPanel();
    renderMessages({ bottom: true });
    renderComposer();
    inputEl.focus({ preventScroll: true });
    void loadActive({ bottom: true });
  }

  async function loadActive(
    options: { silent?: boolean; before?: number; bottom?: boolean } = {},
  ): Promise<void> {
    const conversation = current();
    if (!conversation || state.loading) return;
    state.loading = true;
    if (!options.silent) setStatus(options.before ? '正在加载更早消息…' : '正在刷新消息…');
    try {
      const fetched = await api.messages(conversation, state.selfId, {
        take: state.limits.count,
        ...(options.before !== undefined ? { before: options.before } : {}),
      });
      if (disposed || scope.signal.aborted) return;
      const key = conversation.key;
      const existing = state.messages.get(key) ?? [];
      const merged = mergeMessages(existing, fetched);
      const changed = messageSignature(existing) !== messageSignature(merged);
      state.messages.set(key, merged);
      if (options.before !== undefined && !fetched.length) state.hasOlder.set(key, false);
      if (!options.silent) {
        setStatus(fetched.length ? `已更新 ${fetched.length} 条消息` : '暂无新消息', 'success');
      }
      if (key === state.activeKey && changed) {
        renderMessages({
          bottom: options.bottom === true,
          preserveScroll: options.before !== undefined,
        });
        renderConversations();
      }
    } catch (error) {
      if (!disposed) setStatus(`刷新失败：${errorText(error)}`, 'error');
    } finally {
      state.loading = false;
    }
  }

  async function send(): Promise<void> {
    const conversation = current();
    if (!conversation) return;
    const content = inputEl.value;
    if (!content.trim()) {
      setStatus('消息不能为空', 'error');
      return;
    }
    if (Number.isFinite(state.limits.length) && content.length > state.limits.length) {
      setStatus(`消息长度超过限制：${content.length} / ${state.limits.length}`, 'error');
      return;
    }
    const localId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const pending: ChatMessage = {
      id: localId,
      localId,
      conversationKey: conversation.key,
      senderId: state.selfId,
      targetId: conversation.id,
      content,
      body: parseMessageBody(content),
      time: Math.floor(Date.now() / 1000),
      isSelf: true,
      sendState: 'pending',
    };
    const key = conversation.key;
    state.messages.set(key, mergeMessages(state.messages.get(key) ?? [], [pending]));
    inputEl.value = '';
    saveDraft(key, '');
    renderMessages({ bottom: true });
    renderConversations();
    renderComposer();
    setStatus('正在发送…');
    try {
      const result = await api.send(conversation, state.selfId, content);
      if (disposed) return;
      state.token = { ...state.token, ...result.token };
      const remaining = (state.messages.get(key) ?? []).filter(
        (message) => message.localId !== localId,
      );
      state.messages.set(key, mergeMessages(remaining, result.messages));
      setStatus('已发送', 'success');
      renderMessages({ bottom: true });
      renderConversations();
      renderToken();
      void loadActive({ silent: true, bottom: true });
    } catch (error) {
      if (disposed) return;
      const messages = state.messages.get(key) ?? [];
      state.messages.set(
        key,
        messages.map((message) =>
          message.localId === localId ? { ...message, sendState: 'failed' } : message,
        ),
      );
      setStatus(`发送失败：${errorText(error)}`, 'error');
      renderMessages({ bottom: true });
    }
    renderComposer();
  }

  async function retry(id: string): Promise<void> {
    const conversation = current();
    const message = (state.messages.get(conversation?.key ?? '') ?? []).find(
      (item) => item.localId === id,
    );
    if (!conversation || !message) return;
    state.messages.set(
      conversation.key,
      (state.messages.get(conversation.key) ?? []).filter((item) => item.localId !== id),
    );
    inputEl.value = message.content;
    renderComposer();
    await send();
  }

  function discard(id: string): void {
    const key = state.activeKey;
    if (!key) return;
    state.messages.set(
      key,
      (state.messages.get(key) ?? []).filter((item) => item.localId !== id),
    );
    renderMessages();
    renderConversations();
  }

  async function refreshToken(): Promise<void> {
    setStatus('正在查询 Token…');
    try {
      state.token = { ...state.token, ...(await api.token()) };
      if (disposed) return;
      renderToken();
      setStatus('Token 已更新', 'success');
    } catch (error) {
      if (!disposed) setStatus(`Token 查询失败：${errorText(error)}`, 'error');
    }
  }

  async function sync(): Promise<void> {
    setStatus('正在同步会话…');
    try {
      const snapshot = await api.info();
      if (disposed || scope.signal.aborted) return;
      state.selfId = snapshot.selfId;
      state.limits = snapshot.limits;
      state.token = { ...snapshot.token };
      state.conversations = withRealNames(snapshot.conversations);
      state.byKey = new Map(
        state.conversations.map((conversation) => [conversation.key, conversation]),
      );
      loadDrafts();
      if (!state.byKey.has(state.activeKey)) {
        state.activeKey = state.conversations[0]?.key ?? '';
        inputEl.value = state.drafts[state.activeKey] ?? '';
      }
      renderAll({ bottom: true });
      setStatus(
        state.conversations.length
          ? `已同步 ${state.conversations.length} 个会话`
          : '没有可用的会话',
        state.conversations.length ? 'success' : 'error',
      );
      if (state.activeKey) await loadActive({ silent: true, bottom: true });
      renderGroupPanel();
    } catch (error) {
      if (!disposed) {
        setStatus(`同步失败：${errorText(error)}`, 'error');
        renderConversations();
      }
    }
  }

  function onMessagesClick(event: MouseEvent): void {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const action = target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'older') {
      const conversation = current();
      const oldest = conversation ? (state.messages.get(conversation.key) ?? [])[0] : undefined;
      if (oldest && Number.isFinite(oldest.time)) void loadActive({ before: oldest.time });
      return;
    }
    if (action === 'retry') {
      const id = target.closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id) void retry(id);
      return;
    }
    if (action === 'discard') {
      const id = target.closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id) discard(id);
    }
  }

  conversationsEl.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const key = target.closest<HTMLElement>('[data-key]')?.dataset.key;
    if (key) selectConversation(key);
  });
  messagesEl.addEventListener('click', onMessagesClick);
  tabsEl.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const tab = target.closest<HTMLElement>('[data-scope]');
    if (!tab) return;
    state.scope = (tab.dataset.scope as ChatScope) ?? 'all';
    for (const item of tabsEl.querySelectorAll<HTMLElement>('[data-scope]')) {
      const active = item.dataset.scope === state.scope;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-selected', String(active));
    }
    renderConversations();
  });
  searchEl.addEventListener('input', () => {
    state.query = searchEl.value;
    renderConversations();
  });
  inputEl.addEventListener('input', () => {
    renderComposer();
    saveDraft(state.activeKey, inputEl.value);
  });
  inputEl.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    if (!sendEl.disabled) void send();
  });
  sendEl.addEventListener('click', () => void send());
  shell.addEventListener('click', (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const action = target.dataset.action;
    if (action === 'refresh') void loadActive();
    if (action === 'token') void refreshToken();
    if (action === 'group') {
      state.groupPanel = !state.groupPanel;
      renderGroupPanel();
    }
    if (action === 'group-close') {
      state.groupPanel = false;
      renderGroupPanel();
    }
    if (action === 'group-new') void createGroup();
  });
  const onVisibilityChange = () => {
    if (!document.hidden) void loadActive({ silent: true });
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  scope.defer(() => {
    disposed = true;
    window.clearInterval(timer);
    window.clearTimeout(frame);
    window.clearTimeout(draftTimer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (state.activeKey && inputEl.value) saveDraft(state.activeKey, inputEl.value);
    persistDrafts();
    fonts.remove();
    host.remove();
    original.style.display = previousDisplay;
  });

  timer = window.setInterval(() => {
    if (document.hidden) return;
    void loadActive({ silent: true });
  }, refreshInterval);
  frame = window.setTimeout(() => {
    void sync();
  }, 0);
}

function buildShell(): HTMLElement {
  const chat = element('div', 'chat');
  chat.innerHTML = `<aside class="sidebar" aria-label="会话列表">
    <div class="sidebar-head">
      <input class="search" type="search" placeholder="搜索会话 / ID" aria-label="搜索会话">
      <button type="button" class="ghost new-group" data-action="group-new" title="创建群聊">新建群</button>
    </div>
    <div class="tabs" role="tablist" aria-label="会话类型">
      <button type="button" class="tab is-active" data-scope="all" role="tab" aria-selected="true">全部</button>
      <button type="button" class="tab" data-scope="user" role="tab" aria-selected="false">私聊</button>
      <button type="button" class="tab" data-scope="group" role="tab" aria-selected="false">群聊</button>
    </div>
    <div class="conversations" role="list" aria-live="polite"></div>
    <p class="empty" hidden>暂无会话</p>
  </aside>
  <section class="main" aria-label="聊天内容">
    <header class="main-head">
      <div class="identity">
        <div class="title">请选择会话</div>
        <div class="meta">同步会话后可开始聊天</div>
      </div>
      <div class="head-actions">
        <button type="button" class="ghost" data-action="token" title="查询 Token 用量">Token</button>
        <button type="button" class="ghost" data-action="refresh" title="刷新当前会话">刷新</button>
        <button type="button" class="ghost" data-action="group" title="群成员与管理" disabled>群管理</button>
      </div>
    </header>
    <p class="status" role="status" aria-live="polite"></p>
    <div class="messages" role="log" aria-live="polite"></div>
    <div class="composer">
      <textarea class="input" rows="3" placeholder="输入消息，Enter 发送，Shift+Enter 换行" aria-label="消息内容"></textarea>
      <div class="composer-foot">
        <span class="token">Token: -- / --</span>
        <span class="counter">0 / --</span>
        <button type="button" class="send" data-action="send">发送</button>
      </div>
    </div>
    <aside class="group-panel" hidden aria-label="群管理">
      <header class="group-head">
        <strong class="group-title">群管理</strong>
        <button type="button" class="ghost" data-action="group-close">关闭</button>
      </header>
      <div class="group-members"></div>
      <div class="group-actions"></div>
    </aside>
  </section>`;
  return chat;
}
