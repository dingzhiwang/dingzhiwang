import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createAppServer } from '../server.mjs';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  return 'http://127.0.0.1:' + server.address().port;
}

async function environment(t, model = 'fixture') {
  const calls = [];
  let answer = { status: 'ok', kind: 'custom', title: '陶艺釉料档案', fields: [
    { label: '釉料名称', type: 'text' }, { label: '烧制温度', type: 'number' }
  ] };
  const mock = http.createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'fixture:latest', details: { format: 'gguf' } }] }));
    assert.equal(req.url, '/api/chat');
    const parts = [];
    for await (const chunk of req) parts.push(chunk);
    const call = JSON.parse(Buffer.concat(parts));
    calls.push(call);
    res.end(JSON.stringify({ message: { content: typeof answer === 'string' ? answer : JSON.stringify(answer) } }));
  });
  const source = await listen(t, mock);
  const app = createAppServer({ model, fetchModel: (url, options) => {
    assert.equal(new URL(url).origin, 'http://127.0.0.1:11434');
    return fetch(source + new URL(url).pathname, options);
  } });
  const origin = await listen(t, app);
  const submit = (payload, options = {}) => fetch(origin + '/api/plan', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...options }, body: JSON.stringify(payload)
  });
  return { origin, calls, submit, output(value) { answer = value; } };
}

test('real HTTP workflow talks to mock Ollama, validates generated fields, revises without losing keys', async t => {
  const env = await environment(t);
  assert.deepEqual(await (await fetch(env.origin + '/api/model')).json(), { enabled: true });
  assert.match(await (await fetch(env.origin)).text(), /meta name="looplane-model" content="local"/);
  const created = await env.submit({ prompt: '做一个陶艺釉料档案' });
  assert.equal(created.status, 200);
  const { spec, engine } = await created.json();
  assert.equal(engine, 'Ollama · fixture');
  assert.equal(spec.title, '陶艺釉料档案');
  assert.deepEqual(spec.fields.map(f => [f.label, f.type]), [['釉料名称', 'text'], ['烧制温度', 'number']]);
  assert.match(spec.fields[0].key, /^f_/);
  const upstream = env.calls[0];
  assert.equal(upstream.stream, false);
  assert.equal(upstream.format.type, 'object');
  assert.equal(upstream.tools, undefined);
  env.output({ status: 'ok', dark: true, fields: [{ label: '调配日期', type: 'date' }] });
  const update = await (await env.submit({ prompt: '换深色，增加调配日期', previous: spec })).json();
  assert.equal(update.spec.dark, true);
  assert.deepEqual(update.spec.fields.slice(0, 2), spec.fields);
  assert.equal(update.spec.fields[2].type, 'date');
  assert.deepEqual(JSON.parse(env.calls[1].messages[1].content).previous, spec);
});

test('model unavailable, malformed output and unsupported output expose distinct results', async t => {
  const env = await environment(t);
  env.output('unparseable');
  assert.equal((await (await env.submit({ prompt: '釉料登记' })).json()).code, 'model_output');
  env.output({ status: 'unsupported', reason: '当前生成器不能处理实时协作。' });
  assert.equal((await (await env.submit({ prompt: '实时协作' })).json()).code, 'unsupported');
  const off = await environment(t, '');
  assert.deepEqual(await (await fetch(off.origin + '/api/model')).json(), { enabled: false });
  assert.doesNotMatch(await (await fetch(off.origin)).text(), /meta name="looplane-model"/);
  assert.equal((await off.submit({ prompt: '制作书单' })).status, 503);
  assert.equal(off.calls.length, 0);
});

test('model route accepts same-origin JSON and only public assets are served', async t => {
  const env = await environment(t);
  assert.equal((await env.submit({ prompt: '费用账本' }, { origin: 'https://example.test' })).status, 403);
  assert.equal((await env.submit({ prompt: '费用账本' }, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await env.submit({ prompt: 'x'.repeat(24001) })).status, 413);
  assert.equal((await env.submit({ prompt: '   ' })).status, 400);
  assert.equal((await fetch(env.origin + '/server.mjs')).status, 404);
  assert.equal((await fetch(env.origin + '/studio.css')).status, 200);
  assert.equal(env.calls.length, 0);
});

test('static client makes zero requests and configured client probes once before sending a prompt', async t => {
  const priorDoc = globalThis.document, priorFetch = globalThis.fetch;
  t.after(() => {
    if (priorDoc === undefined) delete globalThis.document; else globalThis.document = priorDoc;
    globalThis.fetch = priorFetch;
  });
  const paths = [];
  globalThis.document = { querySelector: () => null };
  let mode = 'ok';
  globalThis.fetch = async path => {
    paths.push(path);
    if (path === '/api/model') return Response.json({ enabled: true });
    if (mode === 'error') return Response.json({ code: 'unsupported', message: '无法实时同步。' }, { status: 422 });
    return Response.json({ spec: { kind: 'reading' }, steps: ['验证'], engine: 'Ollama · fixture' });
  };
  const { planWithServer } = await import('../dist/model-client.mjs');
  assert.equal(await planWithServer('书单'), null);
  assert.deepEqual(paths, []);
  globalThis.document.querySelector = () => ({});
  assert.equal((await planWithServer('书单')).engine, 'Ollama · fixture');
  mode = 'error';
  await assert.rejects(planWithServer('实时同步'), /无法实时同步/);
  assert.deepEqual(paths, ['/api/model','/api/plan','/api/plan']);
});
