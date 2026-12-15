import type { Scope } from '../core/scope';

/** 7FA4 外站题号前缀 → vjudge 题目页地址（与 Better-Names-for-7FA4 的解析保持一致）。 */
const vjudgeUrls: Record<string, (pid: string) => string> = {
  cfgym: (pid) => `https://vjudge.net/problem/Gym-${pid}`,
  cf: (pid) => `https://vjudge.net/problem/CodeForces-${pid}`,
  codeforces: (pid) => `https://vjudge.net/problem/CodeForces-${pid}`,
  atc: (pid) => {
    const match = pid.match(/^atc([a-z]+)(\d+)[_-]?([a-z])$/);
    if (match) {
      const [, letters, digits, suffix] = match;
      return `https://vjudge.net/problem/AtCoder-${letters ?? ''}${digits ?? ''}_${suffix ?? ''}`;
    }
    const base = pid.slice(0, -1);
    const last = pid.slice(-1);
    return `https://vjudge.net/problem/AtCoder-${base}_${last}`;
  },
  luogu: (pid) => `https://vjudge.net/problem/洛谷-${pid}`,
  lg: (pid) => `https://vjudge.net/problem/洛谷-p${pid}`,
  uoj: (pid) => `https://vjudge.net/problem/UniversalOJ-${pid}`,
  qoj: (pid) => `https://vjudge.net/problem/QOJ-${pid}`,
  poj: (pid) => `https://vjudge.net/problem/POJ-${pid}`,
  zoj: (pid) => `https://vjudge.net/problem/ZOJ-${pid}`,
  uva: (pid) => `https://vjudge.net/problem/UVA-${pid}`,
  loj: (pid) => `https://vjudge.net/problem/LightOJ-${pid}`,
  vj: (pid) => `https://vjudge.net/problem/${pid}`,
};

/** 在外站题的题目页按钮组里加一个 Vjudge 跳转按钮。 */
export function enhanceVjudgeLink(scope: Scope): void {
  if (document.getElementById('asterveil-vjudge-btn')) return;
  const source = document.querySelector<HTMLAnchorElement>(
    'a.small.ui.green.button[data-tooltip]',
  );
  if (!source) return;
  const tooltip = source.getAttribute('data-tooltip') ?? '';
  const separator = tooltip.includes('：') ? '：' : ':';
  const parts = tooltip.split(separator);
  if (parts.length !== 2) return;
  const oj = (parts[0] ?? '').trim();
  const pid = (parts[1] ?? '').trim().toLowerCase();
  if (!oj || !pid) return;
  const key = Object.keys(vjudgeUrls).find((prefix) => oj.toLowerCase().includes(prefix));
  const build = key ? vjudgeUrls[key] : undefined;
  if (!build) return;
  let target = '';
  try {
    target = build(pid);
  } catch {
    return;
  }
  if (!target) return;

  let anchor = document.querySelector<Element>('div.ui.buttons.right.floated > a');
  if (!anchor) {
    for (const grid of document.querySelectorAll('div.ui.center.aligned.grid')) {
      const box = grid.querySelector('div.ui.buttons.right.floated');
      if (box?.firstElementChild?.tagName === 'A') {
        anchor = box.firstElementChild;
        break;
      }
    }
  }
  if (!anchor) return;

  const button = document.createElement('a');
  button.id = 'asterveil-vjudge-btn';
  button.className = 'small ui button';
  button.href = target;
  button.target = '_blank';
  button.rel = 'noopener';
  button.setAttribute('data-tooltip', `${oj === 'vj' ? '' : 'vj-'}${oj}-${pid}`);
  button.textContent = 'Vjudge';
  button.style.backgroundColor = '#f2711c';
  button.style.color = '#ffffff';
  const leftGroup = document.querySelector('div.ui.buttons:not(.right.floated)');
  if (leftGroup) {
    leftGroup.append(button);
  } else if (anchor.parentNode) {
    anchor.parentNode.insertBefore(button, anchor);
  } else {
    anchor.closest('div.ui.buttons')?.append(button);
  }
  scope.defer(() => button.remove());
}
