import test from 'node:test';
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { InMemoryBus, NotificationGateway, RingBuffer, isValidChannel } from './notification-gateway';

const CH = 'account:C' + 'A'.repeat(55) + ':events';
const open = (port: number, headers: Record<string, string> = {}, channel = CH) => new Promise<{ status: number; chunks: string[]; close: () => void }>(resolve => {
  const chunks: string[] = [];
  const req = get({ port, path: `/v1/stream?channel=${channel}`, headers }, res => { res.on('data', d => chunks.push(String(d))); resolve({ status: res.statusCode!, chunks, close: () => req.destroy() }); });
});
const tick = () => new Promise(r => setTimeout(r, 30));

test('channel validation', () => { assert.ok(isValidChannel(CH)); assert.ok(!isValidChannel('account:x:events')); });
test('ring buffer keeps last 50', () => {
  const r = new RingBuffer(50); for (let i = 0; i < 60; i++) r.push('c', i, 0);
  assert.equal(r.since('c', 0).length, 50); assert.equal(r.since('c', 58).length, 2);
});
test('SSE delivery, Last-Event-ID replay, per-IP limit', async () => {
  const bus = new InMemoryBus(); const gw = new NotificationGateway(bus, { maxPerIp: 2, heartbeatMs: 100000 }); gw.start();
  const srv = await gw.listen(0); const port = (srv.address() as any).port;
  const a = await open(port); await tick();
  await bus.publish(CH, JSON.stringify({ n: 1 })); await bus.publish(CH, JSON.stringify({ n: 2 })); await tick();
  assert.match(a.chunks.join(''), /id: 2/);
  const b = await open(port, { 'last-event-id': '1' }); await tick();
  assert.match(b.chunks.join(''), /id: 2/); assert.doesNotMatch(b.chunks.join(''), /id: 1\n/);
  assert.equal((await open(port)).status, 429);
  assert.equal((await open(port, {}, 'bogus')).status, 400);
  a.close(); b.close(); gw.stop();
});
