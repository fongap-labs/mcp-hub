/** Scripted, model-free engine. It never contacts a model service; turns are
 *  fixed by the scenario and returned deterministically. */

export interface ScriptedTurn {
  text?: string;
  toolCall?: { name: string; arguments: unknown; id?: string };
  error?: { code: string; message: string };
}

export type MockResponse =
  | { type: 'text'; text: string; done: boolean }
  | { type: 'tool_call'; toolCall: { name: string; arguments: unknown; id: string }; done: boolean }
  | { type: 'error'; error: { code: string; message: string }; done: true };

export type MockProtocol = 'openai-chat' | 'openai-responses' | 'anthropic-messages';

export class MockModelEngine {
  readonly #turns: readonly ScriptedTurn[];
  readonly #chunkSize: number;
  #index = 0;

  constructor(turns: readonly ScriptedTurn[], { chunkSize = 8 }: { chunkSize?: number } = {}) {
    if (!Array.isArray(turns) || turns.length === 0) throw new TypeError('script_requires_turns');
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1 || chunkSize > 4096) throw new TypeError('invalid_chunk_size');
    this.#turns = Object.freeze(turns.map(turn => Object.freeze({ ...turn })));
    this.#chunkSize = chunkSize;
  }

  get turnCount(): number { return this.#turns.length; }
  get stepIndex(): number { return this.#index; }
  get chunkSize(): number { return this.#chunkSize; }
  isExhausted(): boolean { return this.#index >= this.#turns.length; }

  handleTurn(): MockResponse {
    const turn = this.#turns[this.#index];
    if (!turn) return { type: 'error', error: { code: 'SCRIPT_EXHAUSTED', message: 'no scripted turn remains' }, done: true };
    this.#index += 1;
    if (turn.error) return { type: 'error', error: { code: turn.error.code, message: turn.error.message }, done: true };
    if (turn.toolCall) {
      return {
        type: 'tool_call', done: false,
        toolCall: { name: turn.toolCall.name, arguments: turn.toolCall.arguments, id: turn.toolCall.id ?? 'call_' + this.#index },
      };
    }
    return { type: 'text', text: turn.text ?? '', done: true };
  }
}

export function chunkText(text: string, size: number): string[] {
  if (typeof text !== 'string') throw new TypeError('invalid_text');
  if (!Number.isSafeInteger(size) || size < 1) throw new TypeError('invalid_chunk_size');
  const chunks: string[] = [];
  for (let index = 0; index < text.length; index += size) chunks.push(text.slice(index, index + size));
  return chunks.length === 0 ? [''] : chunks;
}

function sse(event: string | undefined, data: unknown): string {
  return (event ? 'event: ' + event + '\n' : '') + 'data: ' + JSON.stringify(data) + '\n\n';
}

/** Protocol-shaped SSE events for a scripted response, split into chunks. */
export function encodeSse(protocol: MockProtocol, response: MockResponse, chunkSize = 8): string[] {
  if (response.type === 'error') {
    return protocol === 'anthropic-messages'
      ? [sse('error', { type: 'error', error: { type: response.error.code, message: response.error.message } })]
      : [sse(undefined, { error: { code: response.error.code, message: response.error.message } })];
  }
  if (response.type === 'tool_call') {
    const args = JSON.stringify(response.toolCall.arguments);
    if (protocol === 'openai-chat') {
      return [
        sse(undefined, { choices: [{ delta: { tool_calls: [{ index: 0, id: response.toolCall.id, type: 'function', function: { name: response.toolCall.name, arguments: '' } }] } }] }),
        ...chunkText(args, chunkSize).map(part => sse(undefined, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: part } }] } }] })),
        'data: [DONE]',
      ];
    }
    if (protocol === 'anthropic-messages') {
      return [
        sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: response.toolCall.id, name: response.toolCall.name, input: {} } }),
        ...chunkText(args, chunkSize).map(part => sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: part } })),
        sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
        sse('message_stop', { type: 'message_stop' }),
      ];
    }
    return [
      sse('response.output_item.added', { type: 'response.output_item.added', item: { type: 'function_call', id: response.toolCall.id, name: response.toolCall.name, arguments: '' } }),
      ...chunkText(args, chunkSize).map(part => sse('response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', delta: part })),
      sse('response.completed', { type: 'response.completed' }),
    ];
  }
  const chunks = chunkText(response.text, chunkSize);
  if (protocol === 'openai-chat') {
    return [...chunks.map(part => sse(undefined, { choices: [{ delta: { content: part } }] })), 'data: [DONE]'];
  }
  if (protocol === 'anthropic-messages') {
    return [
      sse('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      ...chunks.map(part => sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } })),
      sse('content_block_stop', { type: 'content_block_stop', index: 0 }),
      sse('message_stop', { type: 'message_stop' }),
    ];
  }
  return [
    ...chunks.map(part => sse('response.output_text.delta', { type: 'response.output_text.delta', delta: part })),
    sse('response.completed', { type: 'response.completed' }),
  ];
}
