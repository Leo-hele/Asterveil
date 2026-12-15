import { editorName, pdfEnabled } from './edition';

// Metadata is safe to import in the popup, worker, and content script.
export const moduleCatalog = [
  {
    id: 'homework',
    title: editorName,
    description: pdfEnabled
      ? '在线作答、导出图片和 PDF、提交 PDF，以及折叠已提交作业。'
      : '在线作答、导出和提交图片，以及折叠已提交作业。',
    defaultEnabled: true,
  },
  {
    id: 'problem-copy',
    title: '复制题面',
    description: '',
    defaultEnabled: true,
  },
  {
    id: 'ui-polish',
    title: '界面微调',
    description: '调整导航、面板和表格的配色与间距。',
    defaultEnabled: true,
  },
  {
    id: 'navigation-progress',
    title: '加载进度条',
    description: '保留当前画面，等目标页就绪后切换。按 Esc 可提前显示目标页。',
    defaultEnabled: true,
  },
  {
    id: 'home-layout',
    title: '自定义首页',
    description: '在“首页布局”中选择板块、调整左右栏与排列顺序。',
    defaultEnabled: true,
  },
  {
    id: 'user-names',
    title: 'Better Names',
    description: '根据 Better Names 数据库显示姓名，悬停可查看原用户名。',
    defaultEnabled: true,
  },
  {
    id: 'local-avatars',
    title: '头像替换',
    description: '',
    defaultEnabled: true,
  },
  {
    id: 'real-names',
    title: '真实姓名',
    description: '把用户名链接显示为真名，并标注毕业信息。',
    defaultEnabled: true,
  },
  {
    id: 'chat',
    title: '聊天器',
    description: '在 7FA4 Chat（/7fa4-chat 及 /7fa4-chat/web，兼容旧 /chat）页面用自建聊天器替换原聊天界面。',
    defaultEnabled: true,
  },
] as const;

export type ModuleId = (typeof moduleCatalog)[number]['id'];

export function isModuleId(value: unknown): value is ModuleId {
  return moduleCatalog.some((module) => module.id === value);
}
