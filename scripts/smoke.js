for (const endpoint of ['live', 'ready']) {
  const response = await fetch(`http://127.0.0.1:5173/api/v1/health/${endpoint}`, {
    signal: AbortSignal.timeout(5000),
  });
  const data = await response.json();
  if (!response.ok || !data.success || !data.meta.requestId) throw Error(`${endpoint} check failed`);
  console.log(`${endpoint}: HTTP ${response.status}, ${data.data.status}`);
}
