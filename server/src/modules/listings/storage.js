import { createClient } from '@supabase/supabase-js';

export const STORAGE_BUCKET = 'product-images';
const STORAGE_PATH = /^users\/[a-f0-9]{24}\/[a-f0-9]{24}$/;
const MAX_IMAGE_BYTES = 5242880;

const value = (input) => (typeof input === 'string' ? input.trim() : '');

export function storageConfig(env) {
  const [rawUrl, anonKey, serviceKey] = [
    env.SUPABASE_URL,
    env.SUPABASE_ANON_KEY,
    env.SUPABASE_SERVICE_ROLE_KEY,
  ].map(value);
  if (!rawUrl && !anonKey && !serviceKey) return null;
  if (!rawUrl || !anonKey || !serviceKey) throw Error('Incomplete Supabase storage configuration');
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw Error('Invalid Supabase URL');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '') ||
    (url.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(url.hostname))
  )
    throw Error('Invalid Supabase URL');
  for (const key of [anonKey, serviceKey])
    if (key.length > 8192 || /\s/.test(key)) throw Error('Invalid Supabase API key');
  if (anonKey === serviceKey || serviceKey.startsWith('sb_publishable_'))
    throw Error('Supabase service role key required');
  return { url: url.origin, anonKey, serviceKey, bucket: STORAGE_BUCKET };
}

function storageFailure(error, fallback = 'Image storage unavailable.') {
  if (
    error?.statusCode === 404 ||
    error?.status === 404 ||
    error?.code === 'NoSuchKey' ||
    error?.code === 'NotFound'
  )
    return null;
  throw error ?? Error(fallback);
}

export function supabaseAdapter(config, { client } = {}) {
  if (!config?.url || !config?.serviceKey) return null;
  const supabase =
    client ??
    createClient(config.url, config.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  const bucket = supabase.storage.from(config.bucket ?? STORAGE_BUCKET);

  return {
    bucket: config.bucket ?? STORAGE_BUCKET,
    async store(path, bytes) {
      if (!STORAGE_PATH.test(path ?? '')) throw Error('Invalid image storage path');
      if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_IMAGE_BYTES)
        throw Error('Invalid image data');
      const { data, error } = await bucket.upload(path, bytes, {
        contentType: 'image/webp',
        cacheControl: '3600',
        upsert: false,
      });
      if (error) throw error;
      if (!data?.id || data.path !== path) throw Error('Image upload could not be confirmed.');
      return { path: data.path, id: data.id, format: 'webp' };
    },
    async lookup(path) {
      if (!STORAGE_PATH.test(path ?? '')) throw Error('Invalid image storage path');
      const { data, error } = await bucket.info(path);
      if (error) return storageFailure(error);
      if (!data?.id) return null;
      return { path, id: data.id, version: data.version, format: 'webp' };
    },
    async remove(path) {
      if (!STORAGE_PATH.test(path ?? '')) throw Error('Invalid image storage path');
      const { error } = await bucket.remove([path]);
      if (error) storageFailure(error);
    },
    async read(image) {
      if (!STORAGE_PATH.test(image?.publicId ?? '')) throw Error('Image unavailable.');
      const { data, error } = await bucket.download(image.publicId, {}, {
        signal: AbortSignal.timeout(10000),
      });
      if (error) {
        if (storageFailure(error) === null) throw Error('Image unavailable.');
      }
      if (!data || typeof data.arrayBuffer !== 'function') throw Error('Image unavailable.');
      if (typeof data.size === 'number' && data.size > MAX_IMAGE_BYTES)
        throw Error('Image unavailable.');
      if (typeof data.type === 'string' && data.type && !data.type.startsWith('image/'))
        throw Error('Image unavailable.');
      return Buffer.from(await data.arrayBuffer());
    },
  };
}
