import http from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeSpec } from './dist/planner.mjs';
import { normalizeCustom, parseCustom } from './dist/custom.mjs';

const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const ollama = 'http://127.0.0.1:11434';
const mimes = { html: 'text/html', mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const fieldSchema = {
  type: 'object', additionalProperties: false, required: ['label', 'type'],
  properties: { label: { type: 'string', minLength: 1, maxLength: 24 }, type: { enum: ['text', 'number', 'date'] } }
};
const planSchema = {
  type: 'object', required: ['status'], additionalProperties: false,
  properties: {
    status: { enum: ['ok', 'unsupported'] }, reason: { type: 'string', maxLength: 150 },
    kind: { enum: ['reading', 'board', 'ledger', 'custom'] }, title: { type: 'string', maxLength: 60 },
    accent: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
    search: { type: 'boolean' }, stats: { type: 'boolean' }, dark: { type: 'boolean' },
    lanes: { type: 'array', maxItems: 5, minItems: 2, items: { type: 'string', maxLength: 24 } },
    fields: { type: 'array', maxItems: 8, items: fieldSchema },
    removeFields: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 24 } }
  }
};
const role = [
  '你为中文单页应用设计结构。只返回满足 JSON schema 的数据。不要生成程序、命令或链接。',
  '新应用选择 reading（阅读书单）、board（任务状态看板）、ledger（支出账本）或 custom（任意行业的数据档案），给出简短的中文标题。',
  '档案、登记簿、记录集很适合 custom。用户没有列出字段时，请依据业务自行选择 3–6 个有用字段，字段仅有 text、number、date 三种类型。',
  '字段名使用 1–24 个汉字、字母、数字、空格或短横线。内置应用可改名、主题色、搜索、统计、暗色或 2–5 个状态/类别。',
  '追改时只返回要求变更的属性并保留未提及的结构。custom.fields 表示新增或更新。仅在用户明确要求去掉已有字段时使用 removeFields。',
  '若需求包含支付、外部服务、多人同步或不能由上述结构表达的核心行为，返回 status=unsupported 和一句理由。生成器不能实现定义以外的功能。'
].join('\n');

function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(data));
}

function fail(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function readRequest(req) {
  const limit = 24000;
  let bytes = 0;
  const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw fail(413, 'too_large', '请求内容过长。');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw fail(400, 'invalid_request', '请求格式无效。'); }
  if (typeof body?.prompt !== 'string' || !body.prompt.trim() || body.prompt.length > 3000) throw fail(400, 'invalid_prompt', '请提供 1 至 3000 字的指令。');
  let previous = null;
  if (body.previous != null) {
    try { previous = body.previous.kind === 'custom' ? normalizeCustom(body.previous) : normalizeSpec(body.previous); }
    catch { throw fail(400, 'invalid_previous', '当前版本的数据格式无效。'); }
  }
  return { prompt: body.prompt.trim(), previous };
}

function specFromAnswer(answer, previous) {
  if (!answer || answer.status !== 'ok') throw new Error('缺少应用描述。');
  const kind = answer.kind ?? previous?.kind;
  const base = previous?.kind === kind ? previous : null;
  const attributes = {};
  for (const key of ['title', 'accent', 'search', 'stats', 'dark']) {
    if (Object.hasOwn(answer, key)) attributes[key] = answer[key];
  }
  if (kind !== 'custom') {
    if (answer.fields?.length || answer.removeFields?.length) throw new Error('内置应用不支持自定义字段。');
    return normalizeSpec({ ...base, ...attributes, kind, ...(answer.lanes ? { lanes: answer.lanes } : {}) });
  }
  const remove = answer.removeFields ?? [];
  if (!Array.isArray(remove) || remove.length > 8 || remove.some(label => !base?.fields.some(f => f.label === label))) throw new Error('移除字段不存在。');
  const proposed = answer.fields ?? [];
  if (!Array.isArray(proposed) || proposed.length > 8) throw new Error('字段数量无效。');
  const fields = new Map((base?.fields ?? []).filter(f => !remove.includes(f.label)).map(f => [f.key, f]));
  if (proposed.length) {
    const fieldText = proposed.map(f => {
      if (typeof f?.label !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}\s_-]{0,23}$/u.test(f.label) || !['text','number','date'].includes(f.type)) throw new Error('字段描述无效。');
      return f.label + '(' + f.type + ')';
    }).join('、');
    const parsed = parseCustom('字段：' + fieldText, null).spec.fields;
    for (const f of parsed) fields.set(f.key, f);
  }
  for (const key of ['dark', 'stats', 'search']) if (Object.hasOwn(attributes, key) && typeof attributes[key] !== 'boolean') throw new Error('功能开关无效。');
  if (Object.hasOwn(attributes, 'accent') && !/^#[a-f\d]{6}$/i.test(attributes.accent)) throw new Error('主题色无效。');
  return normalizeCustom({ ...base, ...attributes, kind, fields: [...fields.values()] });
}

function modelName(name) {
  return typeof name === 'string' && /^[a-z\d][a-z\d._:/-]{0,110}$/i.test(name) && !/cloud(?:$|:|\/)/i.test(name) ? name : '';
}

function matchedLocalModel(row, model) {
  const withTag = name => name?.split('/').at(-1).includes(':') ? name : name + ':latest';
  return row && !row.remote_model && !row.remote_host && !row.details?.remote_model &&
    [row.name, row.model].filter(name => typeof name === 'string').some(name => withTag(name) === withTag(model));
}

// Tests inject a transport while production always addresses the local Ollama listener.
export function createAppServer({ model = process.env.LOOPLANE_OLLAMA_MODEL, fetchModel = fetch } = {}) {
  const configured = modelName(model);
  let busy = false;
  async function available() {
    if (!configured) return false;
    try {
      const res = await fetchModel(ollama + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(2200) });
      return res.ok && (await res.json()).models?.some(row => matchedLocalModel(row, configured)) === true;
    } catch { return false; }
  }
  async function generate(req, res) {
    if (req.headers.origin !== 'http://' + req.headers.host) throw fail(403, 'origin', '仅允许当前工作台请求模型。');
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) throw fail(415, 'content_type', '请输入 JSON。');
    if (Number(req.headers['content-length'] ?? 0) > 24000) throw fail(413, 'too_large', '请求内容过长。');
    const request = await readRequest(req);
    if (busy) throw fail(503, 'busy', '本地模型正在处理另一个请求。');
    if (!await available()) throw fail(503, 'unavailable', '未检测到配置的本机模型。');
    if (busy) throw fail(503, 'busy', '本地模型正在处理另一个请求。');
    busy = true;
    try {
      const upstream = await fetchModel(ollama + '/api/chat', {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(90000),
        body: JSON.stringify({
          model: configured, stream: false, format: planSchema,
          options: { temperature: 0, num_predict: 950 },
          messages: [{ role: 'system', content: role }, { role: 'user', content: JSON.stringify(request) }]
        })
      });
      if (!upstream.ok) throw fail(503, 'unavailable', '本地模型暂时不可用。');
      const response = await upstream.json();
      const output = response.message?.content;
      if (typeof output !== 'string' || output.length > 24000) throw new Error('模型没有返回结构。');
      const answer = JSON.parse(output);
      if (answer?.status === 'unsupported') throw fail(422, 'unsupported', String(answer.reason || '当前生成器无法实现这个需求。').slice(0,150));
      const spec = specFromAnswer(answer, request.previous);
      if (request.previous && JSON.stringify(spec) === JSON.stringify(request.previous)) throw fail(409, 'unchanged', '本次指令没有更改应用结构。');
      json(res, 200, {
        spec, engine: 'Ollama · ' + configured,
        steps: ['本机模型解析需求', spec.kind === 'custom' ? '验证 ' + spec.fields.length + ' 个字段的录入结构' : '验证应用配置与状态分组']
      });
    } catch (e) {
      if (e.status) throw e;
      throw fail(502, 'model_output', '本地模型没有返回可编译的应用描述。');
    } finally { busy = false; }
  }
  const server = http.createServer(async (req, res) => {
    try {
      const localPort = req.socket.localPort;
      const host = req.headers.host;
      const hosts = ['127.0.0.1', 'localhost', '[::1]'].map(name => localPort === 80 ? name : name + ':' + localPort);
      if (!hosts.includes(host)) throw fail(403, 'host', '请通过本机地址打开工作台。');
      const path = req.url.split('?')[0];
      if (path === '/api/model' && req.method === 'GET') return json(res, 200, { enabled: await available() });
      if (path === '/api/plan' && req.method === 'POST') return await generate(req, res);
      if (!['GET', 'HEAD'].includes(req.method)) throw fail(405, 'method', '请求方法无效。');
      const asset = path === '/' ? 'index.html' : path.slice(1);
      const match = /^[a-zA-Z0-9][a-zA-Z0-9_-]*\.(html|css|js|mjs|svg)$/.exec(asset);
      if (!match) throw fail(404, 'not_found', '资源不存在。');
      let source;
      try {
        const actual = await realpath(resolve(dist, asset));
        if (!actual.startsWith(resolve(dist) + sep)) throw new Error();
        source = await readFile(actual);
      } catch { throw fail(404, 'not_found', '资源不存在。'); }
      if (asset === 'index.html' && configured) source = source.toString('utf8').replace('<head>', '<head>\n  <meta name="looplane-model" content="local">');
      res.writeHead(200, { 'content-type': mimes[match[1]] + '; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : source);
    } catch (err) {
      if (!res.headersSent) json(res, err.status || 500, { code: err.code || 'error', message: err.status ? err.message : '本地服务暂时不可用。' });
      else res.end();
    }
  });
  server.requestTimeout = 20000;
  server.headersTimeout = 10000;
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT || 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 需要在 1–65535 之间。');
  createAppServer().listen(port, '127.0.0.1', () => console.log('Looplane  http://127.0.0.1:' + port));
}
