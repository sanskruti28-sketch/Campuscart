import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from './api.js';
import { openCheckout } from './checkout.js';
import { ReportForm } from './Administration.jsx';

export function useData(path, envelope = false) {
  const [state, set] = useState({ loading: true }),
    [revision, reload] = useState(0);
  useEffect(() => {
    let live = true;
    set({ path, loading: true });
    if (path)
      api(path, { envelope })
        .then((data) => {
          if (live) set({ path, data });
        })
        .catch((error) => {
          if (live) set({ path, error: error.message });
        });
    return () => {
      live = false;
    };
  }, [path, revision, envelope]);
  return { ...(state.path === path ? state : { loading: true }), reload: () => reload((n) => n + 1) };
}
function Data({ state, children }) {
  if (state.loading) return <p role="status">Loading…</p>;
  if (state.error)
    return (
      <p role="alert">
        {state.error} <button onClick={state.reload}>Retry</button> <Link to="/login">Log in</Link>
      </p>
    );
  return children(state.data);
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const pending = useRef(false),
    keys = useRef(new Map());
  async function run(fn) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage('');
    try {
      await fn();
    } catch (err) {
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
  return { busy, message, run, write, setMessage };
}
const money = (n) =>
  Number.isFinite(n)
    ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n / 100)
    : 'Price not set';
export function Photo({ url, title }) {
  const [src, set] = useState(null);
  useEffect(() => {
    let live = true,
      object;
    set(null);
    if (url?.startsWith('/api/v1/media/'))
      api(url.slice(7), { image: true })
        .then((blob) => {
          if (live) {
            object = URL.createObjectURL(blob);
            set(object);
          }
        })
        .catch(() => {});
    return () => {
      live = false;
      if (object) URL.revokeObjectURL(object);
    };
  }, [url]);
  return src ? (
    <img className="photo" src={src} alt={title} />
  ) : (
    <div className="photo empty">No image available</div>
  );
}
export function Shell({ children, admin = false, guest = false }) {
  return (
    <>
      <header>
        <Link to={guest ? '/' : '/account'}>
          <strong>Campus Cart</strong>
        </Link>
        <span>{admin ? 'Administration' : 'TCET marketplace'}</span>
      </header>
      <main className="workspace">
        <nav aria-label="Account navigation">
          {(guest ? [['/browse','Browse products'],['/login?next=/sell','Sell an item'],['/login','Log in'],['/register','Create student account']] : admin
            ? [['/admin/listings', 'Review listings']]
            : [
                ['/market', 'Marketplace'],
                ['/sell', 'Sell an item'],
                ['/mine', 'My listings'],
                ['/wishlist', 'Wishlist'],
                ['/orders/buying', 'Buying'],
                ['/orders/selling', 'Selling'],
                ['/messages', 'Messages'],
                ['/notifications', 'Notifications'],
                ['/reports', 'My reports'],
              ]
          ).map(([href, label]) => (
            <Link key={href} to={href}>
              {label}
            </Link>
          ))}
          {!guest && <Link to="/account">Account</Link>}
        </nav>
        {children}
      </main>
    </>
  );
}
function Card({ item, admin, guest }) {
  return (
    <article>
      <Photo url={item.thumbnailUrl} title={item.title} />
      <p className="eyebrow">
        {item.category?.name ?? 'Draft'} · {item.status}
      </p>
      <h2>
        <Link to={`${guest ? '/browse' : admin ? '/admin/listings' : '/items'}/${item.id}`}>
          {item.title || 'Untitled draft'}
        </Link>
      </h2>
      <p>
        {money(item.priceMinor)} · {item.condition?.replace('_', ' ')}
      </p>
      <p>{item.seller?.name}</p>
    </article>
  );
}
export function Listings({ scope }) {
  const guest = scope === 'guest';
  const admin = scope === 'admin',
    market = scope === 'market' || guest;
  const [params, setParams] = useSearchParams();
  const [pages, setPages] = useState([]),
    [cursor, setCursor] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const key = `${scope}:${params}`;
  const category = useData('/categories');
  const endpoint = {
    admin: '/admin/listings',
    market: '/listings',
    guest: '/catalog',
    mine: '/me/listings',
    wishlist: '/me/wishlist',
  }[scope];
  const pageRef = useRef(0);
  async function fetchPage(after, reset = false) {
    const gen = ++pageRef.current;
    setBusy(true);
    setError('');
    if (reset) {
      setPages([]);
      setCursor(null);
    }
    const query = new URLSearchParams(params);
    if (after) query.set('cursor', after);
    try {
      const { data, meta } = await api(`${endpoint}?${query}`, { envelope: true });
      if (gen !== pageRef.current) return;
      setPages((prev) => (reset ? data : [...prev, ...data]));
      setCursor(meta.nextCursor);
    } catch (err) {
      if (gen === pageRef.current) setError(err.message);
    } finally {
      if (gen === pageRef.current) setBusy(false);
    }
  }
  useEffect(() => {
    fetchPage(null, true);
    return () => {
      pageRef.current++;
    };
  }, [key]);
  const a = useAction();
  return (
    <Shell admin={admin} guest={guest}>
      <h1>
        {{ admin: 'Listing review', market: 'Marketplace', guest: 'Browse products', mine: 'My listings', wishlist: 'Wishlist' }[scope]}
      </h1>
      {scope !== 'wishlist' && (
        <form
          className="filters"
          key={params.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const [k, v] of new FormData(e.currentTarget)) if (v) next.set(k, v);
            setParams(next);
          }}
        >
          <label>
            Search
            <input name="q" defaultValue={params.get('q') ?? ''} />
          </label>
          <label>
            Category
            <select name="categoryId" defaultValue={params.get('categoryId') ?? ''}>
              <option value="">All categories</option>
              {category.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Condition
            <select name="condition" defaultValue={params.get('condition') ?? ''}>
              <option value="">Any condition</option>
              {['LIKE_NEW', 'GOOD', 'FAIR', 'POOR'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {['minPriceMinor', 'maxPriceMinor'].map((k, i) => (
            <label key={k}>
              {i ? 'Maximum' : 'Minimum'} price (paise)
              <input name={k} type="number" min="0" defaultValue={params.get(k) ?? ''} />
            </label>
          ))}
          <label>
            Sort
            <select name="sort" defaultValue={params.get('sort') ?? 'newest'}>
              {['newest', 'oldest', 'price_asc', 'price_desc'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          {!market && (
            <label>
              Status
              <select name="status" defaultValue={params.get('status') ?? ''}>
                <option value="">All statuses</option>
                {[
                  'DRAFT',
                  'PENDING_REVIEW',
                  'ACTIVE',
                  'REJECTED',
                  'REMOVED',
                  'RESERVED',
                  'SOLD',
                  'WITHDRAWN',
                ].map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          )}
          <button>Apply filters</button>
          <button type="button" onClick={() => setParams({})}>
            Clear filters
          </button>
        </form>
      )}
      {error && (
        <p role="alert">
          {error} <button onClick={() => fetchPage(cursor, !cursor)}>Retry</button>
        </p>
      )}
      {busy && <p role="status">Loading listings…</p>}
      {!busy && !error && !pages.length && <p>No items here yet.</p>}
      <section>
        {pages.map((row) =>
          scope === 'wishlist' ? (
            <div key={row.listingId}>
              {row.listing ? <Card item={row.listing} /> : <p>Item unavailable</p>}
              <button
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    await api(`/me/wishlist/${row.listingId}`, { method: 'DELETE' });
                    fetchPage(null, true);
                  })
                }
              >
                Remove from wishlist
              </button>
            </div>
          ) : (
            <Card key={row.id} item={row} admin={admin} guest={guest} />
          ),
        )}
      </section>
      {cursor && (
        <button disabled={busy} onClick={() => fetchPage(cursor)}>
          Load more
        </button>
      )}
      <p role="status">{a.message}</p>
    </Shell>
  );
}
export function Detail({ admin = false, guest = false }) {
  const { id } = useParams(),
    state = useData(`${guest ? '/catalog' : admin ? '/admin/listings' : '/listings'}/${id}`),
    a = useAction(),
    navigate = useNavigate(),
    [contact, setContact] = useState(null);
  useEffect(() => setContact(null), [id]);
  return (
    <Shell admin={admin} guest={guest}>
      <Data state={state}>
        {(item) => (
          <>
            <h1>{item.title || 'Untitled draft'}</h1>
            <p>
              {item.status} · {money(item.priceMinor)} · {item.condition}
            </p>
            <p>{item.description}</p>
            {item.seller && <p>Listed by {item.seller.name}</p>}
            <section>
              {item.images.map((i) => (
                <Photo key={i.secureUrl} url={i.secureUrl} title={item.title} />
              ))}
            </section>
            {item.moderation && (
              <p>
                Latest review: {item.moderation.action} {item.moderation.reason}
              </p>
            )}
            {guest ? <nav><Link className="primary" to={`/login?next=/items/${id}`}>Log in to buy or contact the seller</Link>
              <Link to="/register">Register as a student</Link><Link to="/browse">Keep browsing</Link></nav> : admin ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget,
                    action = e.nativeEvent.submitter.value,
                    reason = form.elements.reason.value;
                  if (!window.confirm(`${action} this listing?`)) return;
                  a.run(async () => {
                    await a.write(`/admin/listings/${id}/${action}`, {
                      expectedVersion: item.version,
                      ...(action !== 'remove' && { contentRevision: item.contentRevision }),
                      ...(action !== 'approve' && { reason }),
                    });
                    state.reload();
                  });
                }}
              >
                <label>
                  Reason for rejection or removal
                  <textarea name="reason" />
                </label>
                {(item.status === 'PENDING_REVIEW' ? ['approve', 'reject', 'remove'] : ['remove']).map(
                  (k) => (
                    <button disabled={a.busy} value={k} key={k}>
                      {k}
                    </button>
                  ),
                )}
              </form>
            ) : item.viewer.isOwner ? (
              <nav>
                {['DRAFT', 'ACTIVE', 'REJECTED', 'PENDING_REVIEW'].includes(item.status) && (
                  <>
                    <Link to={`/edit/${id}`}>Edit listing</Link>
                    <button
                      disabled={a.busy}
                      onClick={() =>
                        window.confirm('Withdraw this listing?') &&
                        a.run(async () => {
                          await api(`/listings/${id}?expectedVersion=${item.version}`, { method: 'DELETE' });
                          state.reload();
                        })
                      }
                    >
                      Withdraw
                    </button>
                  </>
                )}
              </nav>
            ) : (
              <>
                <nav>
                  <button
                    disabled={a.busy}
                    onClick={() =>
                      a.run(async () => {
                        await api(`/me/wishlist/${id}`, {
                          method: item.viewer.isWishlisted ? 'DELETE' : 'PUT',
                        });
                        state.reload();
                      })
                    }
                  >
                    {item.viewer.isWishlisted ? 'Unsave' : 'Save to wishlist'}
                  </button>
                  <button
                    disabled={a.busy}
                    onClick={() => a.run(async () => setContact(await api(`/listings/${id}/contact`)))}
                  >
                    Show contact options
                  </button>
                </nav>
                {contact && (
                  <nav>
                    {contact.email && <a href={`mailto:${contact.email}`}>Open email app</a>}
                    {contact.whatsappNumber && (
                      <a
                        href={`https://wa.me/${contact.whatsappNumber.slice(1)}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open WhatsApp
                      </a>
                    )}
                    {!contact.email && !contact.whatsappNumber && 'No external contact channels shared.'}
                  </nav>
                )}
                <button
                  disabled={a.busy}
                  onClick={() =>
                    a.run(async () => {
                      const c = await a.write('/conversations', { listingId: id });
                      navigate(`/messages/${c.id}`);
                    })
                  }
                >
                  Message seller
                </button>
                <ReportForm targetType="LISTING" targetId={id} />
                <ReportForm targetType="USER" targetId={item.seller.id} />
                {item.viewer.canReserve && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const paymentMethod = new FormData(e.currentTarget).get('paymentMethod');
                      a.run(async () => {
                        const order = await a.write('/orders', {
                          listingId: id,
                          paymentMethod,
                          expectedPriceMinor: item.priceMinor,
                          expectedContentRevision: item.contentRevision,
                        });
                        navigate(`/order/${order.id}`);
                      });
                    }}
                  >
                    <label>
                      Payment method
                      <select name="paymentMethod">
                        <option value="OFFLINE">Arrange payment directly (offline)</option>
                        <option value="ONLINE_TEST">Razorpay Test Mode — no real funds</option>
                      </select>
                    </label>
                    <button className="primary" disabled={a.busy}>
                      Reserve for {money(item.priceMinor)}
                    </button>
                  </form>
                )}
              </>
            )}
            <p role="status">{a.message}</p>
          </>
        )}
      </Data>
    </Shell>
  );
}
export function Editor() {
  const { id } = useParams(),
    state = useData(id ? `/listings/${id}` : null),
    categories = useData('/categories'),
    a = useAction(),
    navigate = useNavigate();
  const item = state.data;
  const [preview, setPreview] = useState(null),
    uploadKey = useRef(null);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  if (id && !item)
    return (
      <Shell>
        <Data state={state}>{() => null}</Data>
      </Shell>
    );
  return (
    <Shell>
      <h1>{id ? 'Edit listing' : 'Sell an item'}</h1>
      <form
        key={item?.version ?? 0}
        onSubmit={(e) => {
          e.preventDefault();
          const values = Object.fromEntries(new FormData(e.currentTarget));
          a.run(async () => {
            const price = values.price;
            delete values.price;
            if (price && !/^\d+(?:\.\d{1,2})?$/.test(price))
              throw Error('Enter rupees with at most two decimal places.');
            if (price) {
              const [r, p = ''] = price.split('.');
              values.priceMinor = Number(r + p.padEnd(2, '0'));
            }
            const body = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
            const saved = await a.write(
              id ? `/listings/${id}` : '/listings',
              id ? { ...body, expectedVersion: item.version } : body,
              id ? 'PATCH' : 'POST',
            );
            if (id) state.reload();
            else navigate(`/edit/${saved.id}`);
            a.setMessage('Listing saved.');
          });
        }}
      >
        <label>
          Title
          <input name="title" maxLength="120" defaultValue={item?.title} />
        </label>
        <label>
          Description
          <textarea name="description" maxLength="3000" defaultValue={item?.description} />
        </label>
        <label>
          Category
          <select name="categoryId" defaultValue={item?.category?.id}>
            <option value="">Select a category</option>
            {categories.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Condition
          <select name="condition" defaultValue={item?.condition}>
            <option value="">Select condition</option>
            {['LIKE_NEW', 'GOOD', 'FAIR', 'POOR'].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          Price (INR)
          <input
            name="price"
            inputMode="decimal"
            defaultValue={
              item?.priceMinor
                ? `${Math.floor(item.priceMinor / 100)}.${String(item.priceMinor % 100).padStart(2, '0')}`
                : ''
            }
          />
        </label>
        <p>Save your draft before uploading photos. Changes to a published listing require another review.</p>
        <button className="primary" disabled={a.busy}>
          Save listing
        </button>
      </form>
      {item && (
        <>
          <section>
            {item.images.map((i, index) => (
              <div key={i.publicId}>
                <Photo url={i.secureUrl} title={item.title} />
                <button
                  disabled={a.busy}
                  onClick={() =>
                    window.confirm('Remove this photo?') &&
                    a.run(async () => {
                      await api(
                        `${i.secureUrl.replace('/api/v1/media', '')}?expectedVersion=${item.version}`,
                        { method: 'DELETE' },
                      );
                      state.reload();
                    })
                  }
                >
                  Remove photo {index + 1}
                </button>
                {index > 0 && (
                  <button
                    disabled={a.busy}
                    onClick={() =>
                      a.run(async () => {
                        const ids = item.images.map((i) => i.publicId);
                        [ids[index - 1], ids[index]] = [ids[index], ids[index - 1]];
                        await a.write(
                          `/listings/${id}/image-order`,
                          { imagePublicIds: ids, expectedVersion: item.version },
                          'PUT',
                        );
                        state.reload();
                      })
                    }
                  >
                    Move photo {index + 1} earlier
                  </button>
                )}
              </div>
            ))}
          </section>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              data.set('expectedVersion', String(item.version));
              a.run(async () => {
                if (!uploadKey.current) uploadKey.current = crypto.randomUUID();
                await api(`/listings/${id}/images`, {
                  method: 'POST',
                  body: data,
                  headers: { 'Idempotency-Key': uploadKey.current },
                });
                setPreview(null);
                uploadKey.current = null;
                state.reload();
                a.setMessage('Image uploaded.');
              });
            }}
          >
            <label>
              Listing photo
              <input
                type="file"
                required
                name="image"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files[0];
                  uploadKey.current = null;
                  if (
                    file &&
                    (file.size > 5242880 || !['image/png', 'image/webp', 'image/jpeg'].includes(file.type))
                  ) {
                    e.target.value = '';
                    setPreview(null);
                    a.setMessage('Select a JPEG, PNG or WebP up to 5 MB.');
                  } else setPreview(file ? URL.createObjectURL(file) : null);
                }}
              />
            </label>
            {preview && <img className="photo" src={preview} alt="Selected upload preview" />}
            <button disabled={a.busy}>{a.busy ? 'Saving…' : 'Upload photo'}</button>
          </form>
          <button
            disabled={a.busy}
            onClick={() =>
              a.run(async () => {
                await a.write(`/listings/${id}/submit`, { expectedVersion: item.version });
                navigate(`/items/${id}`);
              })
            }
          >
            Submit for moderation
          </button>
        </>
      )}
      <p role="status">{a.message}</p>
    </Shell>
  );
}
export function Orders() {
  const { side, id } = useParams();
  const [params, setParams] = useSearchParams();
  const orderQuery = new URLSearchParams(params);
  orderQuery.set('side', side);
  const state = useData(id ? `/orders/${id}` : `/me/orders?${orderQuery}`, !id),
    events = useData(id ? `/orders/${id}/events?${params}` : null, true),
    a = useAction(),
    navigate = useNavigate();
  return (
    <Shell>
      <h1>{id ? 'Order details' : side === 'buying' ? 'Buying orders' : 'Selling orders'}</h1>
      {!id && (
        <form
          className="filters"
          key={`${side}:${params}`}
          onSubmit={(e) => {
            e.preventDefault();
            const q = new URLSearchParams();
            for (const [k, v] of new FormData(e.currentTarget)) if (v) q.set(k, v);
            setParams(q);
          }}
        >
          <label>
            Order status
            <select name="status" defaultValue={params.get('status') ?? ''}>
              <option value="">All statuses</option>
              {['RESERVED', 'CONFIRMED', 'COMPLETED', 'EXPIRED', 'CANCELLED', 'REVIEW_REQUIRED'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <label>
            Payment method
            <select name="paymentMethod" defaultValue={params.get('paymentMethod') ?? ''}>
              <option value="">All payment methods</option>
              <option value="OFFLINE">Offline</option>
              <option value="ONLINE_TEST">Online test</option>
            </select>
          </label>
          <button>Apply filters</button>
        </form>
      )}
      <Data state={state}>
        {(data) =>
          id ? (
            <>
              <h2>{data.itemSnapshot.title}</h2>
              <p>
                {money(data.amountMinor)} · Order: {data.status}
              </p>
              <p>Payment: {data.paymentStatus}</p>
              <p>
                Buyer: {data.buyer.name} · Seller: {data.seller.name}
              </p>
              <p>
                {data.paymentMethod === 'OFFLINE'
                  ? 'Arrange payment directly. Campus Cart records buyer and seller acknowledgments only.'
                  : 'Test payment — no real funds charged or sent to the seller.'}
              </p>
              <p>Reservation deadline: {new Date(data.reservation.expiresAt).toLocaleString()}</p>
              <button
                disabled={a.busy}
                onClick={() =>
                  a.run(async () => {
                    const c = await a.write('/conversations', { orderId: id, listingId: data.listingId });
                    navigate(`/messages/${c.id}`);
                  })
                }
              >
                Open order conversation
              </button>
              <details
                onToggle={(e) => {
                  if (e.currentTarget.open) events.reload();
                }}
              >
                <summary>Order history</summary>
                <Data state={events}>
                  {({ data: rows, meta }) => (
                    <>
                      <ol>
                        {rows.map((r) => (
                          <li key={r.id}>
                            {new Date(r.createdAt).toLocaleString()} · {r.eventType}
                          </li>
                        ))}
                      </ol>
                      {meta.nextCursor && (
                        <button onClick={() => setParams({ cursor: meta.nextCursor })}>Older events</button>
                      )}
                      {params.has('cursor') && <button onClick={() => setParams({})}>Latest events</button>}
                    </>
                  )}
                </Data>
              </details>
              {data.paymentMethod === 'OFFLINE' && (
                <dl>
                  {Object.entries({
                    'Buyer reported payment': data.offline?.buyerPaidAt,
                    'Seller acknowledged receipt': data.offline?.sellerReceivedAt,
                    'Buyer received item': data.handoff?.buyerReceivedAt,
                    'Seller handed over item': data.handoff?.sellerHandedOverAt,
                  }).map(([label, date]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{date ? new Date(date).toLocaleString() : 'Awaiting acknowledgment'}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <nav>
                {data.permittedActions.map((action) => (
                  <button
                    key={action}
                    disabled={a.busy}
                    onClick={() =>
                      window.confirm(`Confirm ${action.replaceAll('/', ' ').replaceAll('-', ' ')}?`) &&
                      a.run(async () => {
                        if (action === 'payment/checkout') a.setMessage(await openCheckout(data, a.write));
                        else
                          await a.write(
                            `/orders/${id}/${action}`,
                            action === 'request-review' ? { reasonCode: 'ORDER_DISPUTE' } : {},
                          );
                        state.reload();
                      })
                    }
                  >
                    {action === 'payment/checkout'
                      ? 'Pay in Razorpay Test Mode'
                      : action.split('/').pop().replaceAll('-', ' ')}
                  </button>
                ))}
                <button onClick={state.reload}>Refresh status</button>
              </nav>
            </>
          ) : data.data.length ? (
            <>
              {data.data.map((o) => (
                <article key={o.id}>
                  <Link to={`/order/${o.id}`}>{o.itemSnapshot.title}</Link>
                  <p>
                    {money(o.amountMinor)} · {o.status} · {o.paymentStatus}
                  </p>
                </article>
              ))}
              {data.meta.nextCursor && (
                <button
                  onClick={() => {
                    const q = new URLSearchParams(params);
                    q.set('cursor', data.meta.nextCursor);
                    setParams(q);
                  }}
                >
                  Older orders
                </button>
              )}
              {params.has('cursor') && (
                <button
                  onClick={() => {
                    const q = new URLSearchParams(params);
                    q.delete('cursor');
                    setParams(q);
                  }}
                >
                  Latest orders
                </button>
              )}
            </>
          ) : (
            <p>No orders yet.</p>
          )
        }
      </Data>
      <p role="status">{a.message}</p>
    </Shell>
  );
}
