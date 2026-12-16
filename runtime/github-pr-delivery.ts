import { collectApprovedWorktreeChanges, type CollectedChanges } from './worktree-change-collector.ts';
import { TaskSubmissionError, type AllowedActor } from './authorized-task-producer.ts';

const REF = /^task_[a-f0-9]{64}$/;
const SHA = /^[0-9a-f]{40}$/;
const API = 'https://api.github.com';

export type GitHubFetcher = (input: string, init: RequestInit) => Promise<Response>;

type GitHubJson = GitHubPayload | GitHubPayload[];

interface RequestOptions {
  method?: string;
  body?: unknown;
  allowNotFound?: boolean;
}

interface GitHubPayload {
  [key: string]: unknown;
  type?: unknown;
  id?: unknown;
  login?: unknown;
  full_name?: unknown;
  default_branch?: unknown;
  archived?: unknown;
  disabled?: unknown;
  permissions?: { push?: unknown };
  head?: { ref?: string };
  base?: { ref?: string };
  body?: unknown;
  state?: unknown;
  number?: unknown;
  html_url?: unknown;
  object?: { sha?: unknown };
  tree?: { sha?: unknown };
  sha?: unknown;
  message?: unknown;
  parents?: Array<{ sha?: unknown }>;
}

export interface DeliveryTaskRecord {
  repository: string;
  sourceSha: string;
  authorizedActorId: number;
}

export interface DeliveryJournalPort {
  taskForDelivery(taskRef: string): DeliveryTaskRecord;
}

export interface AuthorizedGithubDeliveryOptions {
  journal: DeliveryJournalPort;
  workspaceRoots: Record<string, string>;
  allowedActors: AllowedActor[];
  githubFetch?: GitHubFetcher;
  collectChanges?: (options: { taskRef: string; repository: string; sourceSha: string; workspaceRoots: Record<string, string> }) => CollectedChanges;
}

export interface DeliveryResult {
  taskRef: string;
  status: 'review_pending';
  pullRequest: number;
  url: string;
  replayed: boolean;
}

export interface AuthorizedGithubDelivery {
  deliver(input: { authorization: unknown; body: unknown }): Promise<DeliveryResult>;
}

function reject(status: number, code: string): never { throw new TaskSubmissionError(status, code); }

function userToken(header: unknown): string {
  if (typeof header !== 'string' || header.length > 320 ||
      !/^Bearer [A-Za-z0-9_.-]{20,300}$/.test(header)) reject(401, 'github_identity_required');
  return header.slice(7);
}

async function request(fetcher: GitHubFetcher, path: string, bearer: string, { method = 'GET', body, allowNotFound = false }: RequestOptions = {}): Promise<GitHubJson | null> {
  let response: Response;
  try {
    response = await fetcher(API + path, {
      method,
      headers: {
        Authorization: 'Bearer ' + bearer,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(15000),
    });
  } catch { reject(503, 'delivery_github_unavailable'); }
  if (allowNotFound && response.status === 404) return null;
  if (response.status === 401) reject(401, 'github_identity_required');
  if (response.status === 403 || response.status === 404) reject(403, 'github_delivery_denied');
  if (response.status === 409 || response.status === 422) reject(409, 'github_delivery_conflict');
  if (!response.ok) reject(503, 'delivery_github_unavailable');
  let payload: unknown;
  try { payload = await response.json(); } catch { reject(503, 'delivery_github_unavailable'); }
  if (!payload || typeof payload !== 'object') reject(503, 'delivery_github_unavailable');
  // GitHub list endpoints return JSON arrays; callers narrow them explicitly.
  return payload as GitHubJson;
}

function objectPayload(payload: GitHubJson | null | undefined): GitHubPayload | null {
  return payload && !Array.isArray(payload) ? payload : null;
}

/**
 * User-initiated PR delivery after the Runtime has safely completed and
 * reconciled a task. The user re-authenticates at delivery time: no user
 * GitHub token was stored in task data or given to Claude/Runner.
 * Commits use GitHub Git Data API; token never enters Git command argv/env.
 */
export function createAuthorizedGithubDelivery({
  journal, workspaceRoots, allowedActors, githubFetch = fetch,
  collectChanges = collectApprovedWorktreeChanges,
}: AuthorizedGithubDeliveryOptions): AuthorizedGithubDelivery {
  if (!journal || typeof journal.taskForDelivery !== 'function' ||
      typeof githubFetch !== 'function' || typeof collectChanges !== 'function' ||
      !workspaceRoots || typeof workspaceRoots !== 'object' ||
      !Array.isArray(allowedActors) || allowedActors.length < 1 ||
      !allowedActors.every(a => Number.isSafeInteger(a.id) && a.id > 0 &&
        typeof a.login === 'string')) throw new TypeError('invalid_delivery_components');
  const approvedActors = new Map(allowedActors.map(a => [a.id, a.login.toLowerCase()]));
  const inFlight = new Set<string>();

  return {
    async deliver({ authorization, body }): Promise<DeliveryResult> {
      const input = body as Record<string, unknown> | null;
      if (!input || Array.isArray(input) || typeof input !== 'object' ||
          Object.keys(input).length !== 1 || typeof input.taskRef !== 'string' || !REF.test(input.taskRef)) {
        reject(400, 'invalid_delivery_request');
      }
      const taskRef = input.taskRef;
      const token = userToken(authorization);
      if (inFlight.has(taskRef)) reject(409, 'delivery_already_running');
      inFlight.add(taskRef);
      try {
        // Complete AND reconciled state is required. Old tasks without the
        // originating user ID cannot be delivered and must be resubmitted.
        let task: DeliveryTaskRecord;
        try { task = journal.taskForDelivery(taskRef); }
        catch { reject(409, 'runtime_task_not_deliverable'); }
        if (!SHA.test(task.sourceSha) ||
            !Object.hasOwn(workspaceRoots, task.repository) ||
            !approvedActors.has(task.authorizedActorId)) reject(403, 'delivery_not_authorized');
        const user = objectPayload(await request(githubFetch, '/user', token));
        if (!user || user.type !== 'User' || user.id !== task.authorizedActorId ||
            typeof user.login !== 'string' ||
            approvedActors.get(user.id as number) !== user.login.toLowerCase()) {
          reject(403, 'delivery_not_authorized');
        }
        const repo = objectPayload(await request(githubFetch, '/repos/' + task.repository, token));
        if (!repo || repo.full_name !== task.repository || repo.default_branch !== 'main' ||
            repo.archived || repo.disabled || repo.permissions?.push !== true) {
          reject(403, 'github_repository_denied');
        }

        const plan = collectChanges({
          taskRef, repository: task.repository,
          sourceSha: task.sourceSha, workspaceRoots,
        });
        if (!plan || plan.repository !== task.repository ||
            plan.taskRef !== taskRef || plan.sourceSha !== task.sourceSha ||
            !Array.isArray(plan.changes) || !plan.changes.length) {
          reject(409, 'delivery_worktree_invalid');
        }

        const prefix = '/repos/' + task.repository;
        const marker = '<!-- fongap-task:' + taskRef + ' -->';
        const title = 'fix: 交付受控编程任务 ' + taskRef.slice(5, 13);
        const existing = await request(githubFetch,
          prefix + '/pulls?state=all&base=main&head=' +
          encodeURIComponent('fongap-labs:' + plan.branch) + '&per_page=50', token);
        if (!Array.isArray(existing)) reject(503, 'delivery_github_unavailable');
        const pulls = existing as GitHubPayload[];
        const matching = pulls.filter(p => p.head?.ref === plan.branch &&
          p.base?.ref === 'main' && typeof p.body === 'string' && p.body.includes(marker));
        if (pulls.length && matching.length !== 1) reject(409, 'delivery_pr_conflict');
        if (matching.length === 1) {
          const pr = matching[0];
          if (!pr || pr.state !== 'open' || !Number.isSafeInteger(pr.number) ||
              typeof pr.html_url !== 'string' || !/^https:\/\/github\.com\/fongap-labs\/[A-Za-z0-9_.-]+\/pull\/[0-9]+$/.test(pr.html_url)) {
            reject(409, 'delivery_pr_conflict');
          }
          return { taskRef, status: 'review_pending', pullRequest: pr.number as number,
            url: pr.html_url, replayed: true };
        }

        // A moved main may invalidate reviewed task content; do not publish
        // a new branch/PR against a different baseline.
        const main = objectPayload(await request(githubFetch, prefix + '/git/ref/heads/main', token));
        if (!main || main.object?.sha !== task.sourceSha) reject(409, 'delivery_main_moved');
        const baseCommit = objectPayload(await request(githubFetch,
          prefix + '/git/commits/' + task.sourceSha, token));
        const baseTree = baseCommit?.tree?.sha;
        if (typeof baseTree !== 'string' || !SHA.test(baseTree)) reject(503, 'delivery_github_unavailable');

        const blobEntries: Array<{ path: string; mode: string; type: 'blob'; sha: string | null }> = [];
        for (const change of plan.changes) {
          if (change.sha === null) {
            blobEntries.push({ path: change.path, mode: '100644', type: 'blob', sha: null });
          } else {
            const blob = objectPayload(await request(githubFetch, prefix + '/git/blobs', token, {
              method: 'POST', body: { content: change.content, encoding: 'base64' },
            }));
            if (!blob || typeof blob.sha !== 'string' || !SHA.test(blob.sha)) reject(503, 'delivery_github_unavailable');
            blobEntries.push({ path: change.path, mode: change.mode, type: 'blob', sha: blob.sha });
          }
        }
        const tree = objectPayload(await request(githubFetch, prefix + '/git/trees', token, {
          method: 'POST', body: { base_tree: baseTree, tree: blobEntries },
        }));
        if (!tree || typeof tree.sha !== 'string' || !SHA.test(tree.sha)) reject(503, 'delivery_github_unavailable');
        const treeSha = tree.sha;

        const expectedMessage = title + '\n\nTask: ' + taskRef + '\nBase: ' + task.sourceSha;
        let current = objectPayload(await request(githubFetch,
          prefix + '/git/ref/heads/' + plan.branch, token, { allowNotFound: true }));
        if (!current) {
          const commit = objectPayload(await request(githubFetch, prefix + '/git/commits', token, {
            method: 'POST', body: {
              message: expectedMessage, tree: treeSha, parents: [task.sourceSha],
            },
          }));
          if (!commit || typeof commit.sha !== 'string' || !SHA.test(commit.sha)) reject(503, 'delivery_github_unavailable');
          // Create ONLY a new refs/heads/agent/task-* ref; never update main
          // or force-push an existing branch.
          try {
            current = objectPayload(await request(githubFetch, prefix + '/git/refs', token, {
              method: 'POST', body: { ref: 'refs/heads/' + plan.branch, sha: commit.sha },
            }));
          } catch (error) {
            // A lost create response is ambiguous; verify exact branch state.
            current = objectPayload(await request(githubFetch,
              prefix + '/git/ref/heads/' + plan.branch, token, { allowNotFound: true }));
            if (!current) throw error;
          }
        }
        const currentSha = current?.object?.sha;
        if (typeof currentSha !== 'string' || !SHA.test(currentSha)) reject(409, 'delivery_branch_conflict');
        const committed = objectPayload(await request(githubFetch,
          prefix + '/git/commits/' + currentSha, token));
        if (!committed || committed.tree?.sha !== treeSha ||
            committed.message !== expectedMessage ||
            committed.parents?.length !== 1 ||
            committed.parents[0]?.sha !== task.sourceSha) {
          reject(409, 'delivery_branch_conflict');
        }

        const bodyText = [
          '受控 Coding Runtime 提交，待中央 Action Worker 门禁与独立审查。',
          '',
          'Base: ' + task.sourceSha,
          'Task: ' + taskRef,
          'Files: ' + plan.changes.map(change => change.path).join(', '),
          '',
          marker,
        ].join('\n');
        let pr: GitHubPayload | null | undefined;
        try {
          pr = objectPayload(await request(githubFetch, prefix + '/pulls', token, {
            method: 'POST', body: {
              title, head: plan.branch, base: 'main', body: bodyText,
              maintainer_can_modify: false,
            },
          }));
        } catch (error) {
          // The GitHub PR may have been created even when the response was
          // lost. Re-read and verify the task marker before reporting failure.
          const found = await request(githubFetch,
            prefix + '/pulls?state=open&base=main&head=' +
            encodeURIComponent('fongap-labs:' + plan.branch) + '&per_page=50', token);
          pr = Array.isArray(found) ? found.find(x => x.head?.ref === plan.branch &&
            typeof x.body === 'string' && x.body.includes(marker)) : null;
          if (!pr) throw error;
        }
        if (!pr || typeof pr.number !== 'number' || !Number.isSafeInteger(pr.number) ||
            typeof pr.html_url !== 'string' || !/^https:\/\/github\.com\/fongap-labs\/[A-Za-z0-9_.-]+\/pull\/[0-9]+$/.test(pr.html_url)) {
          reject(503, 'delivery_github_unavailable');
        }
        // The central PR Governance validates and may merge separately.
        return { taskRef, status: 'review_pending', pullRequest: pr.number,
          url: pr.html_url, replayed: false };
      } finally { inFlight.delete(taskRef); }
    },
  };
}
