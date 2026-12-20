let accessToken;
let renewal;
export async function socketCredential() {
  if (!accessToken) await restore();
  return accessToken;
}
async function request(path, options = {}) {
  const { method = 'GET', body } = options;
  const multipart = body instanceof FormData;
  const response = await fetch(`/api/v1${path}`, {
    method,
    headers: {
      ...(!multipart && { 'Content-Type': 'application/json' }),
      'X-CSRF-Protection': '1',
      ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      ...options.headers,
    },
    credentials: 'same-origin',
    body: multipart ? body : body === undefined ? undefined : JSON.stringify(body),
  });
  if (options.image && response.ok) return response.blob();
  const result = await response.json();
  if (!response.ok)
    throw Object.assign(new Error(result.error.message), {
      code: result.error.code,
      status: response.status,
    });
  return options.envelope ? result : result.data;
}
function remember(session) {
  accessToken = session.accessToken;
  return session.user;
}
export async function signIn(fields) {
  return remember(await request('/auth/login', { method: 'POST', body: fields }));
}
export async function signOut() {
  try {
    await request('/auth/logout', { method: 'POST', body: {} });
  } finally {
    accessToken = undefined;
  }
}
export function restore() {
  if (!renewal) {
    const rotate = async () => {
      try {
        return remember(await request('/auth/refresh', { method: 'POST', body: {} }));
      } catch (error) {
        if (error.code !== 'REFRESH_CONFLICT') throw error;
        return remember(await request('/auth/refresh', { method: 'POST', body: {} }));
      }
    };
    renewal = (navigator.locks ? navigator.locks.request('campus-cart-refresh', rotate) : rotate()).finally(
      () => {
        renewal = undefined;
      },
    );
  }
  return renewal;
}
export async function api(path, options) {
  try {
    return await request(path, options);
  } catch (err) {
    if (err.status !== 401 || path.startsWith('/auth/')) throw err;
    await restore();
    return request(path, options);
  }
}
