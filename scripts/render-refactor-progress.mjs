/* Regenerate the human-readable refactor ledger from progress.json.
   Run: node scripts/render-refactor-progress.mjs */
import { readFileSync, writeFileSync } from 'node:fs';

const DATA = 'docs/refactor/progress.json';
const TARGET = 'docs/REFACTOR_PROGRESS.md';
const data = JSON.parse(readFileSync(DATA, 'utf8'));
const tasks = data.tasks;
const by = status => tasks.filter(task => task.status === status);
const counts = data.summary;
const line = task => `- [${task.status === 'completed' ? 'x' : ' '}] ${task.taskId} ${task.objective}`;
const section = (title, items) => items.length ? [`## ${title}`, ...items.map(line), ''] : [];
const pending = by('pending');
const visible = pending.slice(0, 60);
const output = [
  '# 任务台账：MCP Hub 全面重构与能力升级',
  '由 `docs/refactor/progress.json` 机器可读状态生成，两者保持同步；不维护两套独立状态。',
  `**仓库**: ${data.repo}  | **分支**: ${data.branch}  | **工作分支**: ${data.workingBranch ?? '（短生命周期 PR 分支）'}  | **基线 Commit**: ${data.baseCommit}  | **生成时间**: ${data.generatedAt}`,
  '## 阻塞（本次执行）',
  ...(data.blockers.length ? data.blockers.map(item => `- ${item}`) : ['（无）']),
  '## 进度汇总',
  `- 总计: ${counts.total}  | 已完成: ${counts.completed}  | 已验证: ${counts.verified}  | 进行中: ${counts.inProgress}  | 待审核: ${counts.awaitingReview}  | 受阻: ${counts.blocked}  | 待执行: ${counts.pending}  | 回归: ${counts.regression}`,
  ...section('已完成', by('completed')),
  ...section('待审核', by('awaiting_review')),
  ...section('进行中', by('in_progress')),
  ...section('受阻任务', by('blocked')),
  '## 待执行',
  ...visible.map(line),
  ...(pending.length > visible.length ? ['', `... 及 ${pending.length - visible.length} 个其余任务（详见 progress.json）`] : []),
  '## 规则',
  '- 重复执行不创建重复模块、重复 PR、重复迁移；不覆盖性能基线；不清空历史台账。',
  '- 未验证、未合并或受阻任务不计入已完成。',
  '',
];
writeFileSync(TARGET, output.join('\n'));
console.log(`rendered ${TARGET}: ${counts.total} tasks`);
