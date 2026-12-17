import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/**
 * Process supervision primitives for local MCP hosts:
 * - bounded restarts with exponential backoff inside a rolling window,
 * - platform-aware process-tree termination (a stdio host may spawn children).
 */

const execFileAsync = promisify(execFile);

export interface RestartDecision {
  action: 'restart' | 'give_up';
  delayMs: number;
}

export interface RestartPolicyOptions {
  maxRestarts?: number;
  windowMs?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

/** A crash loop is bounded: too many restarts inside the window give up. */
export class RestartPolicy {
  readonly #maxRestarts: number;
  readonly #windowMs: number;
  readonly #baseDelayMs: number;
  readonly #maxDelayMs: number;
  readonly #crashes: number[] = [];

  constructor({ maxRestarts = 5, windowMs = 60000, baseDelayMs = 200, maxDelayMs = 5000 }: RestartPolicyOptions = {}) {
    for (const [value, label] of [[maxRestarts, 'max_restarts'], [windowMs, 'window_ms'], [baseDelayMs, 'base_delay_ms'], [maxDelayMs, 'max_delay_ms']] as const) {
      if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('invalid_' + label);
    }
    this.#maxRestarts = maxRestarts;
    this.#windowMs = windowMs;
    this.#baseDelayMs = baseDelayMs;
    this.#maxDelayMs = maxDelayMs;
  }

  #prune(at: number): void {
    while (this.#crashes.length > 0 && at - this.#crashes[0]! >= this.#windowMs) this.#crashes.shift();
  }

  restartsInWindow(at: number): number {
    this.#prune(at);
    return this.#crashes.length;
  }

  recordCrash(at: number): RestartDecision {
    if (!Number.isSafeInteger(at) || at < 0) throw new TypeError('invalid_time');
    this.#prune(at);
    if (this.#crashes.length >= this.#maxRestarts) return { action: 'give_up', delayMs: 0 };
    this.#crashes.push(at);
    const delayMs = Math.min(this.#maxDelayMs, this.#baseDelayMs * 2 ** (this.#crashes.length - 1));
    return { action: 'restart', delayMs };
  }

  recordSuccess(): void { this.#crashes.length = 0; }
}

export type TerminationOutcome = 'terminated' | 'forced' | 'already_gone';

export interface TerminateOptions {
  platform?: NodeJS.Platform;
  graceMs?: number;
  kill?: (pid: number, signal?: NodeJS.Signals | 0) => boolean;
  runTaskkill?: (pid: number) => Promise<void>;
  wait?: (ms: number) => Promise<void>;
}

/**
 * Terminates the whole process tree. On Windows `taskkill /T /F` is used; on
 * POSIX the child must have been spawned in its own process group, which we
 * signal as a group (`-pid`) with a TERM→KILL escalation.
 */
export async function terminateProcessTree(pid: number, {
  platform = process.platform,
  graceMs = 2000,
  kill = process.kill.bind(process),
  runTaskkill,
  wait = ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }),
}: TerminateOptions = {}): Promise<TerminationOutcome> {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new TypeError('invalid_pid');
  const alive = (target: number, signal: NodeJS.Signals | 0 = 0): boolean => {
    try { return kill(target, signal); } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
      throw error;
    }
  };
  if (platform === 'win32') {
    const taskkill = runTaskkill ?? (async (target: number) => {
      await execFileAsync('taskkill', ['/pid', String(target), '/T', '/F'], { windowsHide: true });
    });
    try { await taskkill(pid); return 'terminated'; } catch (error) {
      if (!alive(pid)) return 'already_gone';
      throw error;
    }
  }
  if (!alive(-pid, 0)) return 'already_gone';
  try { kill(-pid, 'SIGTERM'); } catch { /* raced with exit */ }
  await wait(graceMs);
  if (!alive(-pid, 0)) return 'terminated';
  try { kill(-pid, 'SIGKILL'); } catch { /* raced with exit */ }
  return 'forced';
}
