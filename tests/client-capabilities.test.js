import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ClientCapabilityError, assertClientCapabilities, clientSupports, extensionNegotiated, supportedExtensions,
} from '../src/core/client-capabilities.ts';

test('capabilities are validated without rejecting forward-compatible keys', () => {
  assert.deepEqual(assertClientCapabilities({}), {});
  const full = { roots: { listChanged: true }, sampling: {}, elicitation: { form: {} }, experimental: { x: 1 } };
  assert.equal(assertClientCapabilities(full).experimental.x, 1);
  assert.deepEqual(supportedExtensions(assertClientCapabilities({
    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html'] }, 'com.example/rules': {} },
  })), ['com.example/rules', 'io.modelcontextprotocol/ui']);
});

test('malformed capabilities are rejected', () => {
  for (const value of [undefined, null, [], 'capabilities', 42]) {
    assert.throws(() => assertClientCapabilities(value), ClientCapabilityError);
  }
  assert.throws(() => assertClientCapabilities({ sampling: 'yes' }), /invalid_sampling/);
  assert.throws(() => assertClientCapabilities({ extensions: [] }), /invalid_extensions/);
  assert.throws(() => assertClientCapabilities({ extensions: { 'no-slash': {} } }), /invalid_extension_id/);
  assert.throws(() => assertClientCapabilities({ extensions: { 'io.modelcontextprotocol/ui': 'on' } }), /invalid_extension_settings/);
});

test('features are only supported when declared, and extensions need both sides', () => {
  const capabilities = assertClientCapabilities({ elicitation: {} });
  assert.equal(clientSupports(capabilities, 'elicitation'), true);
  assert.equal(clientSupports(capabilities, 'sampling'), false);
  assert.equal(clientSupports(undefined, 'roots'), false);
  assert.equal(extensionNegotiated(capabilities, ['io.modelcontextprotocol/ui'], 'io.modelcontextprotocol/ui'), false,
    'Client did not declare it');
  const ui = assertClientCapabilities({ extensions: { 'io.modelcontextprotocol/ui': {} } });
  assert.equal(extensionNegotiated(ui, ['io.modelcontextprotocol/ui'], 'io.modelcontextprotocol/ui'), true);
  assert.equal(extensionNegotiated(ui, [], 'io.modelcontextprotocol/ui'), false, 'Server must advertise it too');
});
