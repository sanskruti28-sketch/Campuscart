import React, { useState, useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { api, socketCredential } from './api.js';
import { Shell, useAction, useData } from './Marketplace.jsx';
import { ReportForm } from './Administration.jsx';
const destinations = { ORDER: '/order', CONVERSATION: '/messages', LISTING: '/items', REPORT: '/reports' };
export function Community({ inbox = false }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { id } = useParams(),
    list = useData(inbox ? `/me/notifications?unreadOnly=${unreadOnly}` : '/conversations'),
    a = useAction();
  const [messages, setMessages] = useState([]),
    [connected, setConnected] = useState(false),
    [historyError, setHistoryError] = useState(''),
    [body, setBody] = useState('');
  const socket = useRef(null),
    last = useRef(null),
    pending = useRef(null);
  const [older, setOlder] = useState(null);
  useEffect(() => {
    let live = true,
      client,
      fetching = false;
    last.current = null;
    setOlder(null);
    setMessages([]);
    setBody('');
    setHistoryError('');
    function merge(rows) {
      if (!live || !rows.length) return;
      setMessages((previous) => {
        const byId = new Map(previous.map((m) => [m.id, m]));
        rows.forEach((m) => byId.set(m.id, m));
        return [...byId.values()].sort((x, y) => x.sequence - y.sequence);
      });
    }
    async function recover() {
      list.reload();
      if (!id || fetching) return;
      fetching = true;
      try {
        let after = last.current,
          more;
        do {
          const { data, meta } = await api(
            `/conversations/${id}/messages?limit=100${after ? `&after=${after}` : ''}`,
            { envelope: true },
          );
          if (!live) return;
          merge(data);
          if (!after) setOlder(meta.nextCursor);
          more = !!after && meta.hasMore;
          if (meta.forwardAnchor) last.current = meta.forwardAnchor;
          after = last.current;
        } while (more && live);
        setHistoryError('');
      } catch (err) {
        if (live) setHistoryError(err.message);
      } finally {
        fetching = false;
      }
    }
    recover();
    socketCredential()
      .then((token) => {
        if (!live) return;
        client = io({ transports: ['websocket'], auth: { accessToken: token }, reconnectionAttempts: 3 });
        socket.current = client;
        client.on('connect', () => {
          setConnected(true);
          if (id) client.emit('conversation:join', { conversationId: id }, recover);
          else recover();
        });
        client.on('disconnect', () => setConnected(false));
        client.on('connect_error', () => setConnected(false));
        client.on('message:new', recover);
        client.on('conversation:updated', recover);
        client.on('notification:new', () => list.reload());
      })
      .catch(() => {
        if (live) setConnected(false);
      });
    const timer = setInterval(recover, 15000);
    return () => {
      live = false;
      clearInterval(timer);
      client?.disconnect();
      socket.current = null;
    };
  }, [id, inbox]);
  useEffect(() => {
    const lastMessage = messages.at(-1);
    if (id && lastMessage && document.visibilityState === 'visible')
      api(`/conversations/${id}/read`, { method: 'PUT', body: { lastReadMessageId: lastMessage.id } }).catch(
        () => {},
      );
  }, [id, messages]);
  async function send(e) {
    e.preventDefault();
    await a.run(async () => {
      if (!pending.current || pending.current.body !== body || pending.current.id !== id)
        pending.current = { id, body, clientMessageId: crypto.randomUUID() };
      const fields = { body, clientMessageId: pending.current.clientMessageId };
      let m;
      if (socket.current?.connected) {
        try {
          const ack = await socket.current
            .timeout(8000)
            .emitWithAck('message:send', { conversationId: id, ...fields });
          if (ack.success) m = ack.data.message;
        } catch {}
      }
      m ??= await api(`/conversations/${id}/messages`, { method: 'POST', body: fields });
      setMessages((prev) =>
        prev.some((x) => x.id === m.id) ? prev : [...prev, m].sort((x, y) => x.sequence - y.sequence),
      );
      pending.current = null;
      setBody('');
      a.setMessage('Message saved.');
    });
  }
  return (
    <Shell>
      <h1>{inbox ? 'Notifications' : 'Messages'}</h1>
      {inbox && (
        <>
          <label>
            <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />{' '}
            Show unread only
          </label>
          <button
            disabled={a.busy || !list.data?.some((n) => !n.readAt)}
            onClick={() =>
              a.run(async () => {
                await a.write('/me/notifications/read-all');
                list.reload();
                a.setMessage('Notifications marked as read.');
              })
            }
          >
            Mark all as read
          </button>
        </>
      )}
      <p role="status">{connected ? 'Connected' : 'Using periodic refresh'}</p>
      {list.loading && <p>Loading…</p>}
      {list.error && (
        <p role="alert">
          {list.error} <button onClick={list.reload}>Retry</button>
        </p>
      )}
      {list.data && !list.data.length && (
        <p>
          {inbox
            ? unreadOnly
              ? 'No unread notifications.'
              : 'No notifications yet.'
            : 'No conversations yet. Start one from a listing.'}
        </p>
      )}
      {list.data?.map((row) =>
        inbox ? (
          <article key={row.id}>
            <h2>{row.title}</h2>
            <p>{new Date(row.createdAt).toLocaleString()}</p>
            {destinations[row.targetType] && row.targetId && (
              <Link to={`${destinations[row.targetType]}/${row.targetId}`}>
                Open {row.targetType.toLowerCase()}
              </Link>
            )}
            {!row.readAt && (
              <button
                onClick={() =>
                  a.run(async () => {
                    await api(`/me/notifications/${row.id}/read`, { method: 'PUT', body: {} });
                    list.reload();
                  })
                }
              >
                Mark read
              </button>
            )}
          </article>
        ) : (
          <p key={row.id}>
            <Link to={`/messages/${row.id}`}>
              {row.otherParticipant.name} · {row.unreadCount} unread
            </Link>
          </p>
        ),
      )}
      {id && (
        <>
          <h2>Conversation</h2>
          <p role="alert">{historyError}</p>
          {older && (
            <button
              onClick={() =>
                a.run(async () => {
                  const { data, meta } = await api(`/conversations/${id}/messages?cursor=${older}`, {
                    envelope: true,
                  });
                  setMessages((previous) =>
                    [...new Map([...data, ...previous].map((m) => [m.id, m])).values()].sort(
                      (x, y) => x.sequence - y.sequence,
                    ),
                  );
                  setOlder(meta.nextCursor);
                })
              }
            >
              Load older messages
            </button>
          )}
          <ol>
            {messages.map((m) => (
              <li key={m.id}>
                <time>{new Date(m.createdAt).toLocaleTimeString()}</time> {m.body}
                <ReportForm targetType="MESSAGE" targetId={m.id} />
              </li>
            ))}
          </ol>
          <form onSubmit={send}>
            <label>
              Message
              <textarea required maxLength="2000" value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <button disabled={a.busy}>Send message</button>
          </form>
        </>
      )}
      <p role="status">{a.message}</p>
    </Shell>
  );
}
