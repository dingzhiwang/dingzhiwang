// Static hosting omits the meta marker, so it makes no model-related requests.
let probe;
async function modelEndpointEnabled() {
  if (!globalThis.document?.querySelector('meta[name="looplane-model"][content="local"]')) return false;
  if (!probe) {
    probe = fetch('/api/model', { mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(3500) })
      .then(async response => response.ok && response.headers.get('content-type')?.includes('application/json') &&
        (await response.json()).enabled === true)
      .catch(() => false);
  }
  return probe;
}

export async function planWithServer(prompt, previous = null) {
  if (!await modelEndpointEnabled()) return null;
  let response, payload;
  try {
    response = await fetch('/api/plan', {
      method: 'POST', mode: 'same-origin', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, previous }),
      signal: AbortSignal.timeout(100000)
    });
    if (!response.headers.get('content-type')?.includes('application/json')) return null;
    payload = await response.json();
  } catch { return null; }
  if (payload?.code === 'unsupported') throw new Error(payload.message || '当前应用生成器无法完成这个需求。');
  return response.ok && payload?.spec && Array.isArray(payload.steps) && typeof payload.engine === 'string' ? payload : null;
}
