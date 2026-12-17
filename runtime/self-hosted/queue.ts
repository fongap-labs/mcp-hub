import type { QueueBatchPort, QueueMessagePort, QueuePort } from '../../src/core/ports.ts';

/**
 * In-memory queue for self-hosted deployments that have no Cloudflare
 * Queues. Messages are drained explicitly through the same consumer the
 * Worker uses, so local and cloud behavior stay identical.
 */
export interface LocalQueue extends QueuePort {
  size(): number;
  drain(consumer: (batch: QueueBatchPort) => Promise<void>): Promise<number>;
}

export function createLocalQueue(): LocalQueue {
  const pending: Array<{ body: unknown }> = [];
  return {
    async send(body: unknown): Promise<void> { pending.push({ body }); },
    async sendBatch(messages): Promise<void> {
      for (const message of messages) pending.push({ body: message.body });
    },
    size: () => pending.length,
    async drain(consumer: (batch: QueueBatchPort) => Promise<void>): Promise<number> {
      if (pending.length === 0) return 0;
      const claimed = pending.splice(0, pending.length);
      const messages: QueueMessagePort[] = claimed.map(message => ({
        body: message.body,
        ack() { /* delivered */ },
        retry() { pending.push(message); },
      }));
      await consumer({ queue: 'local', messages });
      return claimed.length;
    },
  };
}
