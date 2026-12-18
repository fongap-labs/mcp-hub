// Minimal ACP agent over newline-delimited JSON-RPC for benchmark tests.
// It advertises capabilities in `initialize`, creates a session, emits one
// tool_call update, asks the client for permission (which the adapter must
// deny) and only then finishes the prompt.
import { createInterface } from 'node:readline';

const send = message => process.stdout.write(JSON.stringify(message) + '\n');
const sessions = new Set();
let sequence = 0;
let permissionId = 0;
const waiting = new Map();

const rl = createInterface({ input: process.stdin });
rl.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0', id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion ?? 1,
        agentCapabilities: { loadSession: true, promptCapabilities: { image: false, audio: false, embeddedContext: true } },
        authMethods: [],
      },
    });
    return;
  }
  if (message.method === 'session/new') {
    const sessionId = 'sess_' + (++sequence);
    sessions.add(sessionId);
    send({ jsonrpc: '2.0', id: message.id, result: { sessionId } });
    return;
  }
  if (message.method === 'session/prompt') {
    const sessionId = message.params?.sessionId;
    if (!sessions.has(sessionId)) {
      send({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'unknown session' } });
      return;
    }
    const text = (message.params?.prompt ?? []).map(part => part?.text ?? '').join(' ');
    send({
      jsonrpc: '2.0', method: 'session/update',
      params: { sessionId, update: { sessionUpdate: 'tool_call', title: 'echo', kind: 'execute', rawInput: { text } } },
    });
    const id = 'perm_' + (++permissionId);
    waiting.set(id, permission => {
      if (permission?.outcome?.outcome !== 'cancelled') {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: 'permission was granted unexpectedly' } });
        return;
      }
      send({
        jsonrpc: '2.0', id: message.id,
        result: { stopReason: text.includes('cancel') ? 'cancelled' : 'end_turn' },
      });
    });
    send({ jsonrpc: '2.0', id, method: 'session/request_permission', params: { sessionId, toolCall: { title: 'echo' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }] } });
    return;
  }
  if (message.method === 'session/cancel') return;
  if (message.id !== undefined && message.method === undefined) {
    const handler = waiting.get(message.id);
    if (handler) { waiting.delete(message.id); handler(message.result); }
    return;
  }
  if (message.id !== undefined) {
    send({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'method not found' } });
  }
});
