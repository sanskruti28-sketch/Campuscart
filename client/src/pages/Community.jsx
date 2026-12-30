import React, { useState, useEffect, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { io } from 'socket.io-client';
import { api, getCurrentUser, restore, socketCredential, subscribeUser } from '../lib/api.js';
import { Shell, useData } from './Marketplace.jsx';
import { useAction } from '../lib/hooks.js';
import { ReportForm } from '../components/ReportForm.jsx';
import { Icon, Spinner, StatusMessage } from '../components/ui.jsx';

const destinations = { ORDER: '/order', CONVERSATION: '/messages', LISTING: '/items', REPORT: '/reports' };

export function Community({ inbox = false }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [me, setMe] = useState(() => getCurrentUser());
  const { id } = useParams(),
    list = useData(
      inbox ? `/me/notifications?unreadOnly=${unreadOnly}&limit=100` : '/conversations?limit=100',
    ),
    a = useAction();
  const [messages, setMessages] = useState([]),
    [connected, setConnected] = useState(false),
    [historyError, setHistoryError] = useState(''),
    [body, setBody] = useState('');
  const socket = useRef(null),
    pending = useRef(null),
    recoverRef = useRef(null),
    reloadListRef = useRef(list.reload),
    known = useRef(new Set());
  const [older, setOlder] = useState(false);
  reloadListRef.current = list.reload;
  useEffect(() => {
    const unsubscribe = subscribeUser(setMe);
    if (!getCurrentUser()) restore().then(setMe).catch(() => {});
    return unsubscribe;
  }, []);
  useEffect(() => {
    let live = true,
      client,
      fetching = false,
      initialized = false;
    known.current = new Set();
    setOlder(false);
    setMessages([]);
    setBody('');
    setHistoryError('');
    function merge(rows) {
      if (!live || !rows.length) return;
      rows.forEach((m) => known.current.add(m.id));
      setMessages((previous) => {
        const byId = new Map(previous.map((m) => [m.id, m]));
        rows.forEach((m) => byId.set(m.id, m));
        return [...byId.values()].sort((x, y) => x.sequence - y.sequence);
      });
    }
    async function recover() {
      reloadListRef.current?.();
      if (!id || fetching) return;
      fetching = true;
      try {
        if (!initialized) {
          const { data, meta } = await api(`/conversations/${id}/messages?limit=100&page=1`, {
            envelope: true,
          });
          if (!live) return;
          merge(data);
          initialized = true;
          setOlder(meta.hasMore);
          setHistoryError('');
          return;
        }
        const collected = [];
        let reachedKnown = false;
        for (let page = 1; page <= 100; page++) {
          const { data, meta } = await api(`/conversations/${id}/messages?limit=100&page=${page}`, {
            envelope: true,
          });
          if (!live) return;
          collected.push(...data);
          if (data.some((m) => known.current.has(m.id)) || !meta.hasMore) {
            reachedKnown = true;
            break;
          }
        }
        if (!live) return;
        if (!reachedKnown) {
          setHistoryError('Too many new messages. Reload this conversation.');
          return;
        }
        merge(collected);
        setHistoryError('');
      } catch (err) {
        if (live) setHistoryError(err.message);
      } finally {
        fetching = false;
      }
    }
    recoverRef.current = recover;
    recover();
    const options = {
      transports: ['websocket'],
      auth: (cb) =>
        socketCredential()
          .then((accessToken) => cb({ accessToken }))
          .catch(() => cb({})),
      reconnectionAttempts: 5,
      reconnectionDelayMax: 10000,
    };
    const socketUrl = import.meta.env.VITE_SOCKET_URL;
    client = socketUrl ? io(socketUrl, options) : io(options);
    socket.current = client;
    client.on('connect', () => {
      if (!live) return;
      setConnected(true);
      if (id) client.emit('conversation:join', { conversationId: id }, recover);
      else recover();
    });
    client.on('disconnect', () => live && setConnected(false));
    client.on('connect_error', () => live && setConnected(false));
    client.on('message:new', recover);
    client.on('conversation:updated', recover);
    client.on('notification:new', () => reloadListRef.current?.());
    const onVisible = () => {
      if (document.visibilityState === 'visible') recover();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') recover();
    }, 15000);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
      client?.disconnect();
      socket.current = null;
      recoverRef.current = null;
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
      <div className="page-head">
        <div>
          <p className="eyebrow">Community</p>
          <h1>{inbox ? 'Notifications' : 'Messages'}</h1>
          <p className="lede">
            {inbox
              ? 'Order updates, moderation decisions and listing activity from Campus Cart.'
              : 'Chat with buyers and sellers about listings and arrange a campus handoff.'}
          </p>
        </div>
        {inbox && (
          <div className="page-head__actions">
            <button
              type="button"
              className="button"
              disabled={a.busy || !list.data?.some((n) => !n.readAt)}
              onClick={() =>
                a.run(async () => {
                  await a.write('/me/notifications/read-all');
                  list.reload();
                  a.setMessage('Notifications marked as read.');
                })
              }
            >
              <Icon name="check" size={15} />
              Mark all as read
            </button>
          </div>
        )}
      </div>

      {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}

      <div className={`community-layout ${inbox || !id ? 'community-layout--single' : ''}`.trim()}>
        <section className="community-column" aria-label={inbox ? 'Notifications list' : 'Conversations'}>
          <div className="community-toolbar panel panel--soft">
            <span className={`connection-pill ${connected ? 'connection-pill--live' : ''}`.trim()} role="status">
              {connected ? 'Connected' : 'Using periodic refresh'}
            </span>
            {inbox && (
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => setUnreadOnly(e.target.checked)}
                />
                <span>Show unread only</span>
              </label>
            )}
          </div>

          {list.loading && (
            <div className="loading-panel" role="status">
              <Spinner label="" />
              Loading…
            </div>
          )}
          {list.error && (
            <div className="error-panel" role="alert">
              <Icon name="alert" size={18} />
              <span>{list.error}</span>
              <button type="button" className="button--sm" onClick={list.reload}>
                Retry
              </button>
            </div>
          )}
          {list.data && !list.data.length && (
            <div className="empty-state">
              <span className="empty-state__icon">
                <Icon name={inbox ? 'bell' : 'message'} size={20} />
              </span>
              <strong>{inbox ? 'All quiet' : 'No conversations yet'}</strong>
              <p>
                {inbox
                  ? unreadOnly
                    ? 'No unread notifications.'
                    : 'No notifications yet.'
                  : 'No conversations yet. Start one from a listing.'}
              </p>
              {!inbox && (
                <Link className="button primary" to="/market">
                  Browse marketplace
                </Link>
              )}
            </div>
          )}

          {list.data?.length > 0 && (
            <div className="record-list">
              {list.data.map((row) =>
                inbox ? (
                  <article
                    key={row.id}
                    className={`notification-card ${!row.readAt ? 'notification-card--unread' : ''}`.trim()}
                  >
                    <div className="notification-card__head">
                      <h2>{row.title}</h2>
                      <span className="notification-card__time">
                        {new Date(row.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {row.body && <p>{row.body}</p>}
                    <div className="notification-card__actions">
                      {!row.readAt && (
                        <span className="unread-pill">Unread</span>
                      )}
                      {destinations[row.targetType] && row.targetId && (
                        <Link
                          className="button button--sm"
                          to={`${destinations[row.targetType]}/${row.targetId}`}
                        >
                          Open {row.targetType.toLowerCase()}
                          <Icon name="arrowRight" size={14} />
                        </Link>
                      )}
                      {!row.readAt && (
                        <button
                          type="button"
                          className="button button--sm button--subtle"
                          disabled={a.busy}
                          onClick={() =>
                            a.run(async () => {
                              await api(`/me/notifications/${row.id}/read`, {
                                method: 'PUT',
                                body: {},
                              });
                              list.reload();
                            })
                          }
                        >
                          Mark read
                        </button>
                      )}
                    </div>
                  </article>
                ) : (
                  <article
                    key={row.id}
                    className={`conversation-card ${
                      id === row.id ? 'conversation-card--active' : ''
                    }`.trim()}
                  >
                    <div className="conversation-card__head">
                      <div className="conversation-card__person">
                        <span className="avatar" aria-hidden="true">
                          {initialsOf(row.otherParticipant?.name)}
                        </span>
                        <div>
                          <h2>
                            <Link to={`/messages/${row.id}`}>{row.otherParticipant.name}</Link>
                          </h2>
                          <p>{row.lastMessagePreview?.body ?? 'No messages yet.'}</p>
                        </div>
                      </div>
                      {row.unreadCount > 0 && (
                        <span className="unread-pill">{row.unreadCount} unread</span>
                      )}
                    </div>
                    <div className="conversation-card__meta">
                      {row.lastMessageAt && (
                        <span>
                          <Icon name="clock" size={13} /> {new Date(row.lastMessageAt).toLocaleString()}
                        </span>
                      )}
                      <span>{row.unreadCount} unread</span>
                    </div>
                  </article>
                ),
              )}
            </div>
          )}
        </section>

        {id && !inbox && (
          <section className="panel thread-panel" aria-label="Conversation">
            <div className="panel__head">
              <h2>Conversation</h2>
              <span className="muted">
                <Icon name="lock" size={13} /> Private between participants
              </span>
            </div>
            {historyError && (
              <div className="error-panel" role="alert">
                <Icon name="alert" size={18} />
                <span>{historyError}</span>
                <button type="button" className="button--sm" onClick={() => recoverRef.current?.()}>
                  Retry history
                </button>
              </div>
            )}
            {older && messages.length > 0 && (
              <button
                type="button"
                className="button button--sm"
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    const beforeSequence = messages[0].sequence;
                    const { data, meta } = await api(
                      `/conversations/${id}/messages?limit=100&beforeSequence=${beforeSequence}`,
                      { envelope: true },
                    );
                    data.forEach((m) => known.current.add(m.id));
                    setMessages((previous) =>
                      [...new Map([...data, ...previous].map((m) => [m.id, m])).values()].sort(
                        (x, y) => x.sequence - y.sequence,
                      ),
                    );
                    setOlder(meta.hasMore);
                  })
                }
              >
                Load older messages
              </button>
            )}
            {messages.length ? (
              <ol className="message-list">
                {messages.map((m) => {
                  const isSelf = me && String(m.senderId) === String(me.id);
                  const activeConv = list.data?.find((row) => row.id === id);
                  const senderLabel = isSelf
                    ? 'You'
                    : (activeConv?.otherParticipant?.name ?? 'Student');
                  return (
                    <li key={m.id} className={isSelf ? 'is-self' : undefined}>
                      <div className="message-meta">
                        <strong>{senderLabel}</strong>
                        <time>{new Date(m.createdAt).toLocaleString()}</time>
                      </div>
                      <p>{m.body}</p>
                      {!isSelf && <ReportForm targetType="MESSAGE" targetId={m.id} />}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="muted">No messages in this conversation yet. Say hello below.</p>
            )}
            <form className="composer" onSubmit={send}>
              <label>
                Message
                <textarea
                  required
                  maxLength="2000"
                  placeholder="Write a message…"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                />
              </label>
              <div className="button-row">
                <button className="button primary" disabled={a.busy}>
                  <Icon name="message" size={15} />
                  Send message
                </button>
              </div>
            </form>
          </section>
        )}
      </div>
    </Shell>
  );
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((part) => part[0]).join('') || 'CC').toUpperCase();
}
