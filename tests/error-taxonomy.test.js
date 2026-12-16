import test from 'node:test';
import assert from 'node:assert/strict';
import { RPC_ERROR_CODES, classifyErrorCode } from '../src/gateway/errors.ts';

test('standard codes are classified by category and retryability', () => {
  assert.deepEqual(classifyErrorCode(RPC_ERROR_CODES.HEADER_MISMATCH), { category: 'protocol', code: -32020, retryable: false });
  assert.deepEqual(classifyErrorCode(RPC_ERROR_CODES.UNSUPPORTED_PROTOCOL_VERSION), { category: 'protocol', code: -32022, retryable: false });
  assert.deepEqual(classifyErrorCode(RPC_ERROR_CODES.INVALID_PARAMS), { category: 'protocol', code: -32602, retryable: false });
  assert.deepEqual(classifyErrorCode(RPC_ERROR_CODES.INTERNAL_ERROR), { category: 'internal', code: -32603, retryable: true });
  assert.deepEqual(classifyErrorCode(-32001), { category: 'authorization', code: -32001, retryable: false });
  assert.deepEqual(classifyErrorCode(-32003), { category: 'capacity', code: -32003, retryable: true });
  assert.deepEqual(classifyErrorCode(-31999), { category: 'internal', code: -31999, retryable: false }, 'Unknown codes are never assumed retryable');
  assert.throws(() => classifyErrorCode(1.5), /invalid_error_code/);
});
