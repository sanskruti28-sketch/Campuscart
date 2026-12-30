import { useRef, useState } from 'react';
import { api } from './api.js';

export function useAction() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(false);
  const pending = useRef(false),
    keys = useRef(new Map());
  async function run(fn) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    setError(false);
    try {
      await fn();
    } catch (err) {
      setError(true);
      setMessage(err.message || 'Request failed. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function write(path, body = {}, method = 'POST') {
    const fingerprint = `${method}:${path}:${JSON.stringify(body)}`;
    const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
    keys.current.set(fingerprint, key);
    const result = await api(path, { method, body, headers: { 'Idempotency-Key': key } });
    keys.current.delete(fingerprint);
    return result;
  }
  return {
    busy,
    message,
    error,
    run,
    write,
    setMessage: (text) => {
      setError(false);
      setMessage(text);
    },
  };
}
