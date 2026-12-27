import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EXTENSION_CONTRACT_VERSION, type PlatformExtension } from '../src/extensions/contract.ts';
import { defineExtension, invokeExtension } from '../src/extensions/registry.ts';

function renderer(): PlatformExtension<string, string> {
  return defineExtension({
    manifest: {
      id: 'example.report', version: '1.0.0', kind: 'report_renderer',
      contract_version: EXTENSION_CONTRACT_VERSION, capabilities: ['report:render'],
    },
    input: { parse(value) { if (typeof value !== 'string') throw new Error('Expected text'); return value; } },
    output: { parse(value) { if (typeof value !== 'string') throw new Error('Expected rendered text'); return value; } },
    run: async text => `<p>${text}</p>`,
  });
}

test('extensions validate input, retain provenance and freeze identity', async () => {
  const extension = renderer();
  const result = await invokeExtension(extension, 'evidence', { requestId: 'request-1', capability: 'report:render' });
  assert.equal(result.data, '<p>evidence</p>');
  assert.equal(result.provenance.extension_version, '1.0.0');
  assert.equal(result.provenance.request_id, 'request-1');
  assert.ok(Object.isFrozen(extension.manifest.capabilities));
  await assert.rejects(invokeExtension(extension, {}, { requestId: 'request-2', capability: 'report:render' }), /Expected text/);
});

test('renderers cannot request runtime authority or core ledger writes', async () => {
  const extension = renderer();
  await assert.rejects(invokeExtension(extension, 'x', { requestId: 'request-3', capability: 'runtime:trade' }), /not granted/);
  assert.throws(() => defineExtension({
    ...extension, manifest: { ...extension.manifest, capabilities: ['ledger:write' as never] },
  }), /outside its kind/);
});

test('cancelled extensions do not start, completed core receipts are retained', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(invokeExtension(renderer(), 'x', {
    requestId: 'cancelled', capability: 'report:render', signal: controller.signal,
  }), { name: 'AbortError' });
  const late = new AbortController();
  const extension = defineExtension({ ...renderer(), run: async () => { late.abort(); return 'committed'; } });
  const result = await invokeExtension(extension, 'x', {
    requestId: 'late', capability: 'report:render', signal: late.signal,
  });
  assert.equal(result.data, 'committed');
});
