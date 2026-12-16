import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { isAbsolute, resolve, sep } from 'node:path';
import { realpathSync } from 'node:fs';

const REPO = /^fongap-labs\/[A-Za-z0-9_.-]{1,100}$/;
const SHA = /^[0-9a-f]{40}$/;
const SAFE_BRANCH = /^(?:feat|fix|chore|agent)\/[A-Za-z0-9._/-]{1,140}$/;

export interface CodingTask {
  repository: string;
  prompt: string;
  sourceSha: string;
}

export interface CodingContext {
  signal?: AbortSignal;
  [key: string]: unknown;
}

export interface WorkspacePreparer {
  prepare(task: CodingTask, context: CodingContext | undefined): Promise<string> | string;
}

export type SpawnProcess = typeof spawn;
export type InspectGit = (cwd: string, args: string[]) => string;

export interface ClaudeCodeExecutorOptions {
  executablePath: string;
  workspaceRoots: Record<string, string>;
  maxTurns?: number;
  timeoutMs?: number;
  gitExecutable?: string;
  spawnProcess?: SpawnProcess;
  inspectGit?: InspectGit | null;
  workspacePreparer?: WorkspacePreparer | null;
}

export interface ClaudeCodeExecutor {
  execute(task: unknown, context?: CodingContext): Promise<{ engine: 'claude-code'; summary: string }>;
}

function isCodingTask(value: unknown): value is CodingTask {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const task = value as Record<string, unknown>;
  return typeof task.repository === 'string' && REPO.test(task.repository) &&
    typeof task.prompt === 'string' && task.prompt.trim().length >= 4 && task.prompt.length <= 30000 &&
    typeof task.sourceSha === 'string' && SHA.test(task.sourceSha);
}

/**
 * A concrete, opt-in Claude Code CLI backend. No command or argument from a
 * task is executed directly. Claude is restricted to file read/write tools,
 * no Bash, external MCP, or permission bypass. This is not an OS sandbox.
 */
export function createClaudeCodeExecutor({
  executablePath, workspaceRoots, maxTurns = 12, timeoutMs = 20 * 60_000,
  gitExecutable = 'git', spawnProcess = spawn, inspectGit = null,
  workspacePreparer = null,
}: ClaudeCodeExecutorOptions): ClaudeCodeExecutor {
  if (typeof executablePath !== 'string' || !isAbsolute(executablePath)) {
    throw new TypeError('absolute_claude_executable_required');
  }
  if (!workspaceRoots || typeof workspaceRoots !== 'object' ||
      Array.isArray(workspaceRoots) || !Object.keys(workspaceRoots).length) {
    throw new TypeError('approved_workspaces_required');
  }
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 24 ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 2 * 60 * 60_000) {
    throw new TypeError('invalid_coding_engine_limits');
  }
  if (workspacePreparer !== null && typeof workspacePreparer.prepare !== 'function') {
    throw new TypeError('invalid_workspace_preparer');
  }
  const approved = new Map<string, string>();
  for (const [repo, workspace] of Object.entries(workspaceRoots)) {
    if (!REPO.test(repo) || typeof workspace !== 'string' || !isAbsolute(workspace)) {
      throw new TypeError('invalid_approved_workspace');
    }
    approved.set(repo, resolve(workspace));
  }
  const getGit: InspectGit = inspectGit ?? ((cwd, args) => String(execFileSync(gitExecutable, args, {
    cwd, timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
  })).trim());

  return {
    async execute(task: unknown, context?: CodingContext) {
      if (!isCodingTask(task) || !approved.has(task.repository)) {
        throw new TypeError('unapproved_coding_task');
      }
      const root = approved.get(task.repository) as string;
      const workspace = workspacePreparer
        ? await workspacePreparer.prepare(task, context)
        : root;
      if (typeof workspace !== 'string' || !isAbsolute(workspace)) {
        throw new Error('workspace_preparation_invalid');
      }
      // Trusted preparer may return only a nested per-task worktree in the
      // approved sibling directory, never arbitrary host filesystem paths.
      if (workspacePreparer && !resolve(workspace).startsWith(resolve(root + '.worktrees') + sep)) {
        throw new Error('workspace_outside_approved_root');
      }
      const physical = realpathSync(workspace);
      if (physical !== workspace) throw new Error('workspace_symlink_forbidden');
      const branch = getGit(workspace, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
      if (!SAFE_BRANCH.test(branch) || branch.includes('..') || branch.includes('//')) {
        throw new Error('approved_feature_branch_required');
      }
      const checkedOut = getGit(workspace, ['rev-parse', 'HEAD']);
      if (checkedOut !== task.sourceSha) throw new Error('workspace_source_sha_mismatch');
      if (context?.signal?.aborted) throw new Error('coding_execution_aborted');

      const args = [
        '-p', '--output-format', 'json',
        '--permission-mode', 'dontAsk',
        '--tools', 'Read,Glob,Grep,Edit,Write',
        '--allowedTools', 'Read', 'Glob', 'Grep', 'Edit', 'Write',
        '--strict-mcp-config', '--disallowedTools', 'mcp__*',
        '--no-session-persistence', '--max-turns', String(maxTurns),
      ];
      // Pass only a small set of host configuration variables. Do not forward
      // GITHUB_TOKEN, cloud secrets or arbitrary environment variables.
      const allowedEnv = [
        'PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME',
        'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
        'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'SSL_CERT_FILE',
      ];
      const env: Record<string, string> = {};
      for (const key of allowedEnv) {
        const value = process.env[key];
        if (typeof value === 'string') env[key] = value;
      }
      const signal = context?.signal
        ? AbortSignal.any([context.signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs);
      const output = await new Promise<string>((resolveDone, rejectDone) => {
        let child: ChildProcess;
        try {
          child = spawnProcess(executablePath, args, {
            cwd: workspace, env, shell: false, windowsHide: true, signal,
            stdio: ['pipe', 'pipe', 'pipe'],
          });
        } catch { rejectDone(new Error('coding_engine_spawn_failed')); return; }
        const chunks: Buffer[] = [];
        let length = 0;
        let overflow = false;
        child.stdout?.on('data', (chunk: Buffer) => {
          length += chunk.length;
          if (length > 1024 * 1024) { overflow = true; child.kill(); }
          else chunks.push(chunk);
        });
        child.stderr?.resume(); // Do not print or persist secret-containing stderr.
        child.on('error', () => rejectDone(new Error('coding_engine_spawn_failed')));
        child.on('close', code => {
          if (overflow) return rejectDone(new Error('coding_engine_output_too_large'));
          if (signal.aborted) return rejectDone(new Error('coding_engine_cancelled_or_timed_out'));
          if (code !== 0) return rejectDone(new Error('coding_engine_failed'));
          resolveDone(Buffer.concat(chunks).toString('utf8'));
        });
        try { child.stdin?.end(task.prompt); }
        catch { child.kill(); rejectDone(new Error('coding_engine_input_failed')); }
      });
      let result: unknown;
      try { result = JSON.parse(output); }
      catch { throw new Error('invalid_coding_engine_json'); }
      const record = result && typeof result === 'object' ? result as Record<string, unknown> : null;
      if (!record || record.is_error === true || typeof record.result !== 'string') {
        throw new Error('coding_engine_result_unavailable');
      }
      // Stored only in the encrypted Runtime journal, never returned to Runner.
      return { engine: 'claude-code' as const, summary: record.result.slice(0, 20000) };
    },
  };
}
