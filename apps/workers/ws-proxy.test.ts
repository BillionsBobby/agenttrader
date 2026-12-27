import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import { test, type TestContext } from 'node:test';
import tls from 'node:tls';

import { HttpConnectTunnelAgent } from './ws-proxy.ts';

// Stand-ins for the CONNECT stream and the authenticated destination socket.
// These tests run in their own Node process and never open a connection.
function setup(t: TestContext) {
  const writes: string[] = [];
  const proxy = Object.assign(new EventEmitter(), {
    write(value: string) { writes.push(value); },
    destroy() {},
  });
  const secure = new EventEmitter();
  t.mock.method(net, 'connect', () => proxy);
  const handshake = t.mock.method(tls, 'connect', () => secure);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const agent = new HttpConnectTunnelAgent(new URL('http://proxy.example'));
  const replies: Array<{ error: Error | null; stream: unknown }> = [];
  const returned = agent.createConnection({ host: 'quotes.example' }, (error, stream) => {
    replies.push({ error, stream });
  });
  assert.equal(returned, undefined);
  proxy.emit('connect');
  assert.match(writes[0], /^CONNECT quotes\.example:443 HTTP\/1\.1/);
  return { proxy, secure, handshake, replies };
}

test('the worker receives only the secure socket, after CONNECT and TLS complete', t => {
  const { proxy, secure, handshake, replies } = setup(t);
  proxy.emit('data', Buffer.from('HTTP/1.1 200 Connection established\r\n'));
  assert.equal(handshake.mock.callCount(), 0);
  proxy.emit('data', Buffer.from('\r\n'));
  assert.equal(handshake.mock.callCount(), 1);
  assert.equal(replies.length, 0);
  secure.emit('secureConnect');
  assert.equal(replies.length, 1);
  assert.equal(replies[0].error, null);
  assert.equal(replies[0].stream, secure);
});

test('a rejected proxy handshake never starts destination TLS and reports one error', t => {
  const { proxy, handshake, replies } = setup(t);
  proxy.emit('data', Buffer.from('HTTP/1.1 403 Forbidden\r\n\r\n'));
  proxy.emit('error', new Error('connection closed'));
  assert.equal(handshake.mock.callCount(), 0);
  assert.equal(replies.length, 1);
  assert.match(String(replies[0].error), /Proxy tunnel rejected/);
});
