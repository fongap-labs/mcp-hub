import type { HostDefinition } from './host-manager.ts';
import { RestartPolicy, terminateProcessTree, type TerminationOutcome } from './process-supervision.ts';

/**
 * Supervises one local host child process: bounded crash restarts with the
 * shared policy, configuration hot-update (terminate then start), and safe
 * process-tree shutdown. Spawning and termination are injectable so the state
 * machine is testable without real processes.
 */

export interface SupervisedChild {
  pid: number | undefined;
  exited: Promise<number | null>;
}

export type SupervisorEvent =
  | { type: 'started'; pid: number | undefined }
  | { type: 'crashed'; pid: number | undefined }
  | { type: 'restarted'; pid: number | undefined; delayMs: number }
  | { type: 'gave_up' }
  | { type: 'stopped' }
  | { type: 'reconfigured' };

export type SupervisorState = 'stopped' | 'running' | 'restarting' | 'failed';

export interface SupervisorOptions {
  definition: HostDefinition;
  startChild: (definition: HostDefinition) => SupervisedChild;
  terminate?: (pid: number) => Promise<TerminationOutcome>;
  policy?: RestartPolicy;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
  onEvent?: (event: SupervisorEvent) => void;
}

export class LocalProcessSupervisor {
  #definition: HostDefinition;
  #child: SupervisedChild | null = null;
  #state: SupervisorState = 'stopped';
  #stopping = false;
  #restarts = 0;
  readonly #startChild: SupervisorOptions['startChild'];
  readonly #terminate: (pid: number) => Promise<TerminationOutcome>;
  readonly #policy: RestartPolicy;
  readonly #now: () => number;
  readonly #wait: (ms: number) => Promise<void>;
  readonly #onEvent: (event: SupervisorEvent) => void;

  constructor({
    definition, startChild, terminate, policy, now = Date.now, wait, onEvent,
  }: SupervisorOptions) {
    if (!definition || !Array.isArray(definition.command) || definition.command.length === 0) {
      throw new TypeError('invalid_host_definition');
    }
    if (typeof startChild !== 'function') throw new TypeError('start_child_required');
    this.#definition = definition;
    this.#startChild = startChild;
    this.#terminate = terminate ?? (pid => terminateProcessTree(pid));
    this.#policy = policy ?? new RestartPolicy();
    this.#now = now;
    this.#wait = wait ?? (ms => new Promise<void>(resolve => { setTimeout(resolve, ms); }));
    this.#onEvent = onEvent ?? (() => {});
  }

  state(): SupervisorState { return this.#state; }
  restarts(): number { return this.#restarts; }

  async #watch(child: SupervisedChild): Promise<void> {
    await child.exited;
    if (this.#stopping || this.#child !== child) return;
    this.#onEvent({ type: 'crashed', pid: child.pid });
    const decision = this.#policy.recordCrash(this.#now());
    if (decision.action === 'give_up') {
      this.#state = 'failed';
      this.#onEvent({ type: 'gave_up' });
      return;
    }
    this.#state = 'restarting';
    await this.#wait(decision.delayMs);
    if (this.#stopping) return;
    this.#restarts += 1;
    this.#child = this.#startChild(this.#definition);
    this.#state = 'running';
    this.#onEvent({ type: 'restarted', pid: this.#child.pid, delayMs: decision.delayMs });
    void this.#watch(this.#child);
  }

  async start(): Promise<void> {
    if (this.#state === 'running' || this.#state === 'restarting') return;
    this.#stopping = false;
    this.#state = 'running';
    this.#child = this.#startChild(this.#definition);
    this.#onEvent({ type: 'started', pid: this.#child.pid });
    void this.#watch(this.#child);
  }

  /** Applies a new configuration by terminating the current tree first. */
  async reconfigure(definition: HostDefinition): Promise<void> {
    if (!definition || !Array.isArray(definition.command) || definition.command.length === 0) {
      throw new TypeError('invalid_host_definition');
    }
    const wasRunning = this.#state === 'running' || this.#state === 'restarting';
    await this.stop();
    this.#definition = definition;
    this.#policy.recordSuccess();
    this.#onEvent({ type: 'reconfigured' });
    if (wasRunning) await this.start();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    const child = this.#child;
    this.#child = null;
    if (child?.pid !== undefined) await this.#terminate(child.pid);
    this.#state = 'stopped';
    this.#onEvent({ type: 'stopped' });
  }
}
