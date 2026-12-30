import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../lib/api.js';
import { openCheckout } from '../lib/checkout.js';
import { fetchMediaBlobUrl } from '../lib/mediaCache.js';
import { money, prettyCondition, prettyStatus, statusTone } from '../lib/format.js';
import { Brand, Icon, Spinner, StatusBadge, StatusMessage } from '../components/ui.jsx';
import { ConfirmDialog, ReasonDialog } from '../components/Dialog.jsx';
import { useAction } from '../lib/hooks.js';
import { ReportForm } from '../components/ReportForm.jsx';

export { useAction };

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

export function Data({ state, children }) {
  if (state.loading)
    return (
      <div className="loading-panel" role="status">
        <Spinner label="" />
        Loading…
      </div>
    );
  if (state.error)
    return (
      <div className="error-panel" role="alert">
        <Icon name="alert" size={18} />
        <span>{state.error}</span>
        <button type="button" className="button--sm" onClick={state.reload}>
          Retry
        </button>
        <Link to="/login">Log in</Link>
      </div>
    );
  return children(state.data);
}

export function Photo({ url, title, priority = false }) {
  const isPublicCatalog = url?.startsWith('/api/v1/media/catalog/');
  const isProtected = url?.startsWith('/api/v1/') && !isPublicCatalog;
  const [src, set] = useState(isProtected ? null : url || null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!url) {
      set(null);
      return;
    }
    if (!isProtected) {
      set(url);
      return;
    }
    const controller = new AbortController();
    let live = true;
    set(null);
    fetchMediaBlobUrl(url, () => api(url.slice(7), { image: true }), controller.signal)
      .then((objectUrl) => {
        if (live) set(objectUrl);
      })
      .catch((err) => {
        if (live && err?.name !== 'AbortError') setFailed(true);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [url, isProtected]);
  if (src && !failed)
    return (
      <img
        className="photo"
        src={src}
        alt={title || ''}
        width={640}
        height={480}
        loading={priority ? 'eager' : 'lazy'}
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  if (url && !failed)
    return <div className="photo photo--loading" aria-hidden="true" />;
  return (
    <div className="photo empty">
      <Icon name="photo" size={22} />
      <span>{failed ? 'Image unavailable' : 'No photo yet'}</span>
    </div>
  );
}

export function Breadcrumbs({ items = [] }) {
  if (!items.length) return null;
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <ol>
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`}>
              {item.to && !isLast ? (
                <Link to={item.to}>{item.label}</Link>
              ) : (
                <span aria-current={isLast ? 'page' : undefined}>{item.label}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const navIcons = {
  '/browse': 'compass',
  '/login?next=/sell': 'plus',
  '/login': 'user',
  '/register': 'sparkles',
  '/market': 'compass',
  '/sell': 'plus',
  '/mine': 'tag',
  '/wishlist': 'bookmark',
  '/orders/buying': 'bag',
  '/orders/selling': 'package',
  '/messages': 'message',
  '/notifications': 'bell',
  '/reports': 'flag',
  '/account': 'user',
  '/admin/listings': 'shield',
  '/admin/dashboard': 'chart',
  '/admin/reports': 'flag',
  '/admin/users': 'users',
  '/admin/orders': 'package',
  '/admin/categories': 'tag',
  '/admin/payment-events': 'receipt',
  '/admin/audit-logs': 'clock',
};

export function Shell({ children, admin = false, guest = false }) {
  const location = useLocation();
  const links = guest
    ? [
        ['/browse', 'Browse products'],
        ['/login?next=/sell', 'Sell an item'],
        ['/login', 'Log in'],
        ['/register', 'Create student account'],
      ]
    : admin
      ? [
          ['/admin/dashboard', 'Dashboard'],
          ['/admin/listings', 'Review listings'],
          ['/admin/reports', 'Reports'],
          ['/admin/users', 'Users'],
          ['/admin/orders', 'Orders'],
          ['/admin/categories', 'Categories'],
          ['/admin/payment-events', 'Payment events'],
          ['/admin/audit-logs', 'Audit logs'],
          ['/account', 'Account'],
        ]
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
          ['/account', 'Account'],
        ];
  const mobileLinks = guest
    ? [
        ['/browse', 'Browse'],
        ['/login?next=/sell', 'Sell'],
        ['/login', 'Log in'],
        ['/register', 'Register'],
      ]
    : admin
      ? [
          ['/admin/dashboard', 'Overview'],
          ['/admin/listings', 'Listings'],
          ['/admin/reports', 'Reports'],
          ['/admin/orders', 'Orders'],
          ['/account', 'Account'],
        ]
      : [
          ['/market', 'Browse'],
          ['/sell', 'Sell'],
          ['/messages', 'Messages'],
          ['/orders/buying', 'Orders'],
          ['/account', 'Account'],
        ];
  const mobileIcon = {
    '/browse': 'compass',
    '/market': 'compass',
    '/login?next=/sell': 'plus',
    '/sell': 'plus',
    '/login': 'user',
    '/register': 'sparkles',
    '/messages': 'message',
    '/orders/buying': 'bag',
    '/account': 'user',
    '/admin/dashboard': 'chart',
    '/admin/listings': 'shield',
    '/admin/reports': 'flag',
    '/admin/orders': 'package',
  };
  const isActive = (href) => {
    const path = href.split('?')[0];
    if (location.pathname === href) return true;
    if (path !== '/' && path !== '/browse' && location.pathname.startsWith(`${path}/`)) return true;
    return false;
  };
  return (
    <>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>
      <header className="site-header">
        <div className="container site-header__inner">
          <Link
            to={guest ? '/' : admin ? '/admin/listings' : '/account'}
            className="brand-link"
            aria-label="Campus Cart home"
          >
            <Brand tagline={admin ? 'Administration' : 'TCET student marketplace'} />
          </Link>
          <span className="site-header__context">
            <Icon name={admin ? 'shield' : guest ? 'compass' : 'sparkles'} size={14} />
            {admin ? 'Administration' : guest ? 'Browsing as guest' : 'TCET marketplace'}
          </span>
        </div>
        <div className="app-nav-wrap">
          <nav className="container app-nav" aria-label="Account navigation">
            {links.map(([href, label]) => (
              <Link key={href} to={href} aria-current={isActive(href) ? 'page' : undefined}>
                <Icon name={navIcons[href] ?? 'compass'} size={16} />
                {label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="workspace container">
        {children}
      </main>
      <nav className="mobile-bottom-nav" aria-label="Quick mobile navigation">
        {mobileLinks.map(([href, label]) => (
          <Link key={href} to={href} aria-current={isActive(href) ? 'page' : undefined}>
            <Icon name={mobileIcon[href] ?? 'compass'} size={20} />
            <span>{label}</span>
          </Link>
        ))}
      </nav>
      <footer className="site-footer">
        <div className="container site-footer__inner">
          <span>Campus Cart · Built for TCET students</span>
          <span className="site-footer__note">
            <Icon name="lock" size={13} />
            Razorpay Test Mode only · closed testing
          </span>
        </div>
      </footer>
    </>
  );
}

function WishlistToggle({ item, onChange }) {
  const [saved, setSaved] = useState(!!item.viewer?.isWishlisted);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setSaved(!!item.viewer?.isWishlisted), [item.viewer?.isWishlisted]);
  async function toggle() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/me/wishlist/${item.id}`, { method: saved ? 'DELETE' : 'PUT' });
      setSaved(!saved);
      onChange?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={`button button--sm ${saved ? 'button--success' : ''}`.trim()}
        disabled={busy}
        aria-pressed={saved}
        onClick={toggle}
      >
        <Icon name={saved ? 'bookmarkFill' : 'bookmark'} size={15} />
        {busy ? 'Saving…' : saved ? 'Saved to wishlist' : 'Save to wishlist'}
      </button>
      {error && (
        <span role="alert" className="form-error">
          {error}
        </span>
      )}
    </>
  );
}

function Gallery({ images, title }) {
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [images]);
  if (!images?.length)
    return (
      <div className="empty-state">
        <span className="empty-state__icon">
          <Icon name="photo" size={20} />
        </span>
        <p>No photos yet.</p>
      </div>
    );
  const safeIndex = Math.min(index, images.length - 1);
  const image = images[safeIndex];
  const step = (direction) => setIndex((current) => (current + direction + images.length) % images.length);
  return (
    <section className="gallery" aria-label={`${title || 'Listing'} image gallery`}>
      <Photo
        url={image.secureUrl}
        title={images.length > 1 ? `${title} image ${safeIndex + 1} of ${images.length}` : title}
      />
      {images.length > 1 && (
        <div className="gallery-controls">
          <button type="button" className="button--sm" onClick={() => step(-1)} aria-label="Previous image">
            <Icon name="chevronLeft" size={15} />
            Previous image
          </button>
          <span aria-live="polite">
            Image {safeIndex + 1} of {images.length}
          </span>
          <button type="button" className="button--sm" onClick={() => step(1)} aria-label="Next image">
            Next image
            <Icon name="chevronRight" size={15} />
          </button>
        </div>
      )}
    </section>
  );
}

function ReviewHistory({ listingId, admin = false, refresh = 0 }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let live = true;
    setState({ loading: true });
    api(`${admin ? '/admin' : '/me'}/listings/${listingId}/reviews?limit=10`, { envelope: true })
      .then(({ data }) => {
        if (live) setState({ data });
      })
      .catch((error) => {
        if (live) setState({ error: error.message });
      });
    return () => {
      live = false;
    };
  }, [listingId, admin, refresh, attempt]);
  return (
    <section className="panel panel--soft status-panel" aria-label="Moderation history">
      <h2>Moderation history</h2>
      {state.loading && (
        <p role="status" className="muted">
          Loading moderation history…
        </p>
      )}
      {state.error && (
        <p role="alert" className="form-error">
          {state.error}{' '}
          <button type="button" className="button--sm" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </button>
        </p>
      )}
      {state.data && !state.data.length && <p className="muted">No moderation reviews yet.</p>}
      {state.data?.length > 0 && (
        <ol>
          {state.data.map((review) => (
            <li key={review.id}>
              <strong>{review.action}</strong> on revision {review.contentRevision} ·{' '}
              {new Date(review.createdAt).toLocaleString()}
              {review.reason ? ` — ${review.reason}` : ''}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Card({ item, admin, guest, showWishlist = false, owner = false, onWithdraw, busy = false }) {
  const canManage = ['DRAFT', 'ACTIVE', 'REJECTED', 'PENDING_REVIEW'].includes(item.status);
  const detailHref = `${guest ? '/browse' : admin ? '/admin/listings' : '/items'}/${item.id}`;
  return (
    <article className="listing-card">
      <div className="listing-card__media">
        <Photo url={item.thumbnailUrl} title={item.title || 'Listing photo'} />
      </div>
      <div className="listing-card__body">
        <div className="listing-card__meta">
          <span className="listing-card__category">{item.category?.name ?? 'Draft'}</span>
          <StatusBadge status={item.status} />
        </div>
        <h2>
          <Link to={detailHref}>{item.title || 'Untitled draft'}</Link>
        </h2>
        <p className="listing-card__price">{money(item.priceMinor)}</p>
        <p className="listing-card__sub">
          {[prettyCondition(item.condition), item.seller?.name].filter(Boolean).join(' · ')}
        </p>
        {(admin || owner) && item.updatedAt && (
          <p className="listing-card__note">Updated {new Date(item.updatedAt).toLocaleString()}</p>
        )}
        {item.moderation && (
          <p className={item.moderation.action === 'REJECT' ? 'form-error' : 'listing-card__note'}>
            {item.status === 'REJECTED' && item.moderation.reason
              ? `Changes requested: ${item.moderation.reason}`
              : `Latest review: ${item.moderation.action.toLowerCase()}${
                  item.moderation.reason ? ` — ${item.moderation.reason}` : ''
                }`}
          </p>
        )}
      </div>
      {owner && (
        <nav className="listing-card__actions" aria-label={`Manage ${item.title || 'listing'}`}>
          <Link className="button button--sm" to={`/items/${item.id}`}>
            View listing
          </Link>
          {canManage && (
            <Link className="button button--sm" to={`/edit/${item.id}`}>
              Edit listing
            </Link>
          )}
          {item.claimOrderId && (
            <Link className="button button--sm button--subtle" to={`/order/${item.claimOrderId}`}>
              View reservation order
            </Link>
          )}
          {item.soldOrderId && (
            <Link className="button button--sm button--subtle" to={`/order/${item.soldOrderId}`}>
              View completed order
            </Link>
          )}
          {canManage && onWithdraw && (
            <button
              type="button"
              className="button button--sm button--danger"
              disabled={busy}
              onClick={() => onWithdraw(item)}
            >
              Withdraw listing
            </button>
          )}
        </nav>
      )}
      {showWishlist &&
        (guest ? (
          <div className="listing-card__actions">
            <Link className="button button--sm button--subtle" to={`/login?next=/items/${item.id}`}>
              Log in to save
            </Link>
          </div>
        ) : item.viewer && !item.viewer.isOwner ? (
          <div className="listing-card__actions">
            <WishlistToggle item={item} />
          </div>
        ) : null)}
    </article>
  );
}

export function Listings({ scope }) {
  const guest = scope === 'guest';
  const admin = scope === 'admin',
    market = scope === 'market' || guest;
  const [params, setParams] = useSearchParams();
  const [pages, setPages] = useState([]),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(true),
    [loadedKey, setLoadedKey] = useState(''),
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
  const pageRef = useRef(0),
    attempted = useRef(1);
  async function fetchPage(target = 1, reset = false) {
    const gen = ++pageRef.current;
    attempted.current = target;
    setBusy(true);
    setError('');
    if (reset) {
      setPages([]);
      setPage(1);
      setHasMore(false);
    }
    const query = new URLSearchParams(params);
    query.delete('page');
    if (target > 1) query.set('page', String(target));
    try {
      const { data, meta } = await api(`${endpoint}?${query}`, { envelope: true });
      if (gen !== pageRef.current) return;
      setPages((prev) => (reset ? data : [...prev, ...data]));
      setPage(meta.page ?? target);
      setHasMore(meta.hasMore);
    } catch (err) {
      if (gen === pageRef.current) setError(err.message);
    } finally {
      if (gen === pageRef.current) {
        setBusy(false);
        setLoadedKey(key);
      }
    }
  }
  useEffect(() => {
    fetchPage(1, true);
    return () => {
      pageRef.current++;
    };
  }, [key]);
  const a = useAction();
  const [withdrawTarget, setWithdrawTarget] = useState(null);
  const filterLabels = {
    q: 'Search',
    categoryId: 'Category',
    condition: 'Condition',
    minPriceMinor: 'Minimum price',
    maxPriceMinor: 'Maximum price',
    sort: 'Sort',
    status: 'Status',
  };
  const sortLabels = {
    newest: 'Newest first',
    oldest: 'Oldest first',
    price_asc: 'Price: low to high',
    price_desc: 'Price: high to low',
  };
  const rupeesValue = (minor) =>
    minor && /^\d+$/.test(minor) ? String(Number(minor) / 100) : '';
  const filterDisplay = (key, value) => {
    if (key === 'categoryId') return category.data?.find((c) => c.id === value)?.name ?? value;
    if (key === 'condition') return prettyCondition(value);
    if (key === 'minPriceMinor' || key === 'maxPriceMinor') return money(Number(value));
    if (key === 'sort') return sortLabels[value] ?? value;
    if (key === 'status') return value.replaceAll('_', ' ');
    return value;
  };
  const activeFilters = [...params.entries()].filter(
    ([k, v]) => k !== 'page' && v && !(k === 'sort' && v === 'newest'),
  );
  const loading = busy || loadedKey !== key;
  const emptyMessage =
    scope === 'wishlist'
      ? 'Your wishlist is empty. Save an eligible listing to keep it here.'
      : activeFilters.length > 0
        ? 'No listings match the current filters.'
        : {
            admin: 'No listings match this review queue.',
            mine: 'No listings yet. Create a listing to start selling.',
            market: 'No listings are currently available.',
            guest: 'No products are currently available.',
          }[scope] ?? 'No items here yet.';
  const copy = {
    admin: ['Review queue', 'Listing review', 'Approve, reject or remove listings submitted by students.'],
    market: ['Marketplace', 'Marketplace', 'Browse and search verified second-hand listings from TCET students.'],
    guest: ['Public catalogue', 'Browse products', 'Explore available items and photos. Log in with your college email to buy or sell.'],
    mine: ['Seller dashboard', 'My listings', 'Track drafts, live listings and anything that needs attention.'],
    wishlist: ['Saved items', 'Wishlist', 'Listings you saved to revisit later.'],
  }[scope];
  return (
    <Shell admin={admin} guest={guest}>
      <div className="page-head">
        <div>
          <p className="eyebrow">{copy[0]}</p>
          <h1>{copy[1]}</h1>
          <p className="lede">{copy[2]}</p>
        </div>
        {['market', 'mine'].includes(scope) && (
          <div className="page-head__actions">
            <Link className="button primary" to="/sell">
              <Icon name="plus" size={16} />
              Post a listing
            </Link>
          </div>
        )}
      </div>
      {scope !== 'wishlist' && (
        <form
          className="filters"
          key={params.toString()}
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const [k, v] of new FormData(e.currentTarget)) {
              if (!v) continue;
              if (k === 'minPrice' || k === 'maxPrice') {
                const amount = Number(v);
                if (Number.isFinite(amount) && amount >= 0)
                  next.set(k === 'minPrice' ? 'minPriceMinor' : 'maxPriceMinor', String(Math.round(amount * 100)));
              } else next.set(k, v);
            }
            setParams(next);
          }}
        >
          <label className="filter-wide">
            Search
            <input name="q" type="search" placeholder="Books, calculator, headphones…" defaultValue={params.get('q') ?? ''} />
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
                <option key={c} value={c}>
                  {prettyCondition(c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Minimum price (₹)
            <input
              name="minPrice"
              type="number"
              min="0"
              step="1"
              inputMode="decimal"
              defaultValue={rupeesValue(params.get('minPriceMinor') ?? '')}
            />
          </label>
          <label>
            Maximum price (₹)
            <input
              name="maxPrice"
              type="number"
              min="0"
              step="1"
              inputMode="decimal"
              defaultValue={rupeesValue(params.get('maxPriceMinor') ?? '')}
            />
          </label>
          <label>
            Sort
            <select name="sort" defaultValue={params.get('sort') ?? 'newest'}>
              {Object.entries(sortLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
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
                  <option key={s} value={s}>
                    {s.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="filter-actions">
            <button type="button" className="button" onClick={() => setParams({})}>
              Clear filters
            </button>
            <button className="button primary">
              <Icon name="search" size={15} />
              Apply filters
            </button>
          </div>
        </form>
      )}
      {activeFilters.length > 0 && (
        <ul className="chips" aria-label="Active filters">
          {activeFilters.map(([filterKey, value]) => (
            <li key={filterKey} className="chip">
              {filterLabels[filterKey] ?? filterKey}: {filterDisplay(filterKey, value)}
              <button
                type="button"
                aria-label={`Remove ${filterLabels[filterKey] ?? filterKey} filter`}
                onClick={() => {
                  const next = new URLSearchParams(params);
                  next.delete(filterKey);
                  setParams(next);
                }}
              >
                Remove
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => setParams({})}>
              Clear all filters
            </button>
          </li>
        </ul>
      )}
      {error && (
        <div className="error-panel" role="alert">
          <Icon name="alert" size={18} />
          <span>{error}</span>
          <button
            type="button"
            className="button--sm"
            onClick={() => fetchPage(attempted.current, attempted.current === 1)}
          >
            Retry
          </button>
        </div>
      )}
      {loading && (
        <>
          <p role="status" className="loading-panel">
            <Spinner label="" />
            Loading listings…
          </p>
          {!pages.length && (
            <div className="skeleton-grid" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((n) => (
                <div className="skeleton-card" key={n} />
              ))}
            </div>
          )}
        </>
      )}
      {!loading && !error && !pages.length && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Icon name={scope === 'wishlist' ? 'bookmark' : 'package'} size={20} />
          </span>
          <strong>{activeFilters.length > 0 ? 'No matches found' : 'Nothing here yet'}</strong>
          <p>{emptyMessage}</p>
          {activeFilters.length > 0 && (
            <button type="button" className="button" onClick={() => setParams({})}>
              Clear all filters
            </button>
          )}
        </div>
      )}
      {pages.length > 0 && (
        <section
          className="listing-grid"
          aria-busy={loading}
          aria-label={scope === 'wishlist' ? 'Saved listings' : 'Listings'}
        >
          {pages.map((row) =>
            scope === 'wishlist' ? (
              <div className="listing-card-wrap" key={row.listingId}>
                {row.listing ? (
                  <Card item={row.listing} />
                ) : (
                  <div className="empty-state">
                    <p>Item unavailable</p>
                  </div>
                )}
                <button
                  type="button"
                  className="button button--danger button--sm"
                  disabled={a.busy}
                  onClick={() =>
                    a.run(async () => {
                      await api(`/me/wishlist/${row.listingId}`, { method: 'DELETE' });
                      fetchPage(1, true);
                    })
                  }
                >
                  Remove from wishlist
                </button>
              </div>
            ) : (
              <Card
                key={row.id}
                item={row}
                admin={admin}
                guest={guest}
                showWishlist={market || guest}
                owner={scope === 'mine'}
                busy={a.busy}
                onWithdraw={scope === 'mine' ? (listing) => setWithdrawTarget(listing) : undefined}
              />
            ),
          )}
        </section>
      )}
      {hasMore && !loading && (
        <div className="actions-row">
          <button type="button" className="button" disabled={busy} onClick={() => fetchPage(page + 1)}>
            Load more
          </button>
        </div>
      )}
      {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}
      <ConfirmDialog
        open={!!withdrawTarget}
        title="Withdraw listing?"
        description={`"${withdrawTarget?.title || 'This listing'}" will be removed from the marketplace. You can view it in your history.`}
        confirmLabel="Withdraw listing"
        tone="danger"
        busy={a.busy}
        onCancel={() => setWithdrawTarget(null)}
        onConfirm={async () => {
          const listing = withdrawTarget;
          setWithdrawTarget(null);
          await a.run(async () => {
            await api(`/listings/${listing.id}?expectedVersion=${listing.version}`, {
              method: 'DELETE',
            });
            await fetchPage(1, true);
          });
        }}
      />
    </Shell>
  );
}

export function Detail({ admin = false, guest = false }) {
  const { id } = useParams(),
    state = useData(`${guest ? '/catalog' : admin ? '/admin/listings' : '/listings'}/${id}`),
    a = useAction(),
    navigate = useNavigate(),
    [contact, setContact] = useState(null),
    [confirmState, setConfirmState] = useState(null);
  useEffect(() => setContact(null), [id]);
  return (
    <Shell admin={admin} guest={guest}>
      <Breadcrumbs
        items={[
          {
            to: guest ? '/browse' : admin ? '/admin/listings' : '/market',
            label: guest ? 'Browse products' : admin ? 'Listing review' : 'Marketplace',
          },
          { label: state.data?.title || 'Listing details' },
        ]}
      />
      <Data state={state}>
        {(item) => {
          const reviewRefresh = `${item.version ?? 0}-${item.updatedAt ?? ''}-${item.moderation?.action ?? ''}-${item.moderation?.reason ?? ''}`;
          return (
            <>
              <div className="detail-grid">
                <div className="panel detail-media">
                  <Gallery images={item.images} title={item.title} />
                </div>
                <div className="detail-info">
                  <div className="panel detail-summary">
                    <div className="detail-meta">
                      <span className="eyebrow">{item.category?.name ?? 'Listing'}</span>
                      <StatusBadge status={item.status} />
                    </div>
                    <h1>{item.title || 'Untitled draft'}</h1>
                    <p className="detail-meta">
                      {[prettyCondition(item.condition), item.category?.name]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <p className="detail-price">{money(item.priceMinor)}</p>
                    {item.description && <p className="detail-desc">{item.description}</p>}
                    {item.moderation && (
                      <p
                        className={`moderation-note ${
                          item.status === 'REJECTED' ? 'moderation-note--danger' : ''
                        }`.trim()}
                        role={item.status === 'REJECTED' ? 'alert' : undefined}
                        style={{ marginTop: '0.9rem' }}
                      >
                        {item.status === 'REJECTED' && item.moderation.reason
                          ? `Changes requested: ${item.moderation.reason}`
                          : `Latest review: ${item.moderation.action.toLowerCase()}${
                              item.moderation.reason ? ` — ${item.moderation.reason}` : ''
                            }`}
                      </p>
                    )}
                  </div>

                  {(item.seller || item.updatedAt || item.publishedAt) && (
                    <div className="seller-card">
                      <div className="seller-card__person">
                        <span className="avatar">{initialsOf(item.seller?.name)}</span>
                        <div>
                          <strong>{item.seller?.name || 'Campus Cart student'}</strong>
                          <span>Student seller on TCET campus</span>
                        </div>
                      </div>
                      <div className="seller-card__dates">
                        {item.publishedAt && <span>Published {new Date(item.publishedAt).toLocaleString()}</span>}
                        {item.updatedAt && <span>Last updated {new Date(item.updatedAt).toLocaleString()}</span>}
                      </div>
                    </div>
                  )}

                  {guest ? (
                    <nav className="panel action-panel" aria-label="Listing actions">
                      <h2>Want this item?</h2>
                      <p className="lede">
                        Log in with your verified college email to reserve it, message the seller or save it
                        to your wishlist.
                      </p>
                      <Link className="button primary button--block" to={`/login?next=/items/${id}`}>
                        Log in to buy or contact the seller
                      </Link>
                      <div className="button-row">
                        <Link className="button" to="/register">
                          Register as a student
                        </Link>
                        <Link className="button button--subtle" to="/browse">
                          Keep browsing
                        </Link>
                      </div>
                    </nav>
                  ) : admin ? (
                    <>
                      <form
                        className="panel stack review-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const form = e.currentTarget,
                            action = e.nativeEvent.submitter.value,
                            reason = form.elements.reason.value;
                          setConfirmState({
                            title: `${action[0].toUpperCase()}${action.slice(1)} this listing?`,
                            description:
                              action === 'approve'
                                ? 'This revision will become publicly visible on the marketplace.'
                                : 'The seller will receive your moderation feedback.',
                            confirmLabel: action[0].toUpperCase() + action.slice(1),
                            tone: action === 'approve' ? 'primary' : 'danger',
                            onConfirm: () =>
                              a.run(async () => {
                                await a.write(`/admin/listings/${id}/${action}`, {
                                  expectedVersion: item.version,
                                  ...(action !== 'remove' && { contentRevision: item.contentRevision }),
                                  ...(action !== 'approve' && { reason }),
                                });
                                state.reload();
                              }),
                          });
                        }}
                      >
                        <h2>Moderation decision</h2>
                        <p className="lede">
                          {item.status === 'PENDING_REVIEW'
                            ? 'This listing is waiting for a decision. Rejections and removals require a reason.'
                            : 'Only removal is available for a listing in its current state.'}
                        </p>
                        <label>
                          Reason for rejection or removal
                          <textarea name="reason" placeholder="Explain what needs to change or why this listing is being removed." />
                        </label>
                        <div className="button-row">
                          {(item.status === 'PENDING_REVIEW' ? ['approve', 'reject', 'remove'] : ['remove']).map(
                            (k) => (
                              <button
                                disabled={a.busy}
                                value={k}
                                key={k}
                                className={`button ${
                                  k === 'approve'
                                    ? 'button--success'
                                    : k === 'reject'
                                      ? 'button--danger'
                                      : 'button--danger'
                                }`}
                              >
                                {k}
                              </button>
                            ),
                          )}
                        </div>
                      </form>
                      <ReviewHistory listingId={id} admin refresh={reviewRefresh} />
                    </>
                  ) : item.viewer?.isOwner ? (
                    <>
                      <nav className="panel action-panel" aria-label="Owner actions">
                        <h2>Manage your listing</h2>
                        <div className="button-row">
                          {['DRAFT', 'ACTIVE', 'REJECTED', 'PENDING_REVIEW'].includes(item.status) && (
                            <>
                              <Link className="button primary" to={`/edit/${id}`}>
                                <Icon name="edit" size={15} />
                                Edit listing
                              </Link>
                              <button
                                type="button"
                                className="button button--danger"
                                disabled={a.busy}
                                onClick={() =>
                                  setConfirmState({
                                    title: 'Withdraw this listing?',
                                    description: 'Buyers will no longer be able to view or reserve this item.',
                                    confirmLabel: 'Withdraw listing',
                                    tone: 'danger',
                                    onConfirm: () =>
                                      a.run(async () => {
                                        await api(`/listings/${id}?expectedVersion=${item.version}`, {
                                          method: 'DELETE',
                                        });
                                        state.reload();
                                      }),
                                  })
                                }
                              >
                                Withdraw
                              </button>
                            </>
                          )}
                        </div>
                        {item.claimOrderId && (
                          <Link className="button" to={`/order/${item.claimOrderId}`}>
                            View reservation order
                          </Link>
                        )}
                        {item.soldOrderId && (
                          <Link className="button" to={`/order/${item.soldOrderId}`}>
                            View completed order
                          </Link>
                        )}
                      </nav>
                      <ReviewHistory listingId={id} refresh={reviewRefresh} />
                    </>
                  ) : (
                    <>
                      <div className="panel action-panel">
                        <h2>Get this item</h2>
                        <div className="button-row">
                          <WishlistToggle item={item} onChange={state.reload} />
                          <button
                            type="button"
                            className="button"
                            disabled={a.busy}
                            onClick={() => a.run(async () => setContact(await api(`/listings/${id}/contact`)))}
                          >
                            <Icon name="user" size={15} />
                            Show contact options
                          </button>
                        </div>
                        {contact && (
                          <div className="contact-links">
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
                            {!contact.email && !contact.whatsappNumber && (
                              <span>No external contact channels shared.</span>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          className="button primary button--block"
                          disabled={a.busy}
                          onClick={() =>
                            a.run(async () => {
                              const c = await a.write('/conversations', { listingId: id });
                              navigate(`/messages/${c.id}`);
                            })
                          }
                        >
                          <Icon name="message" size={15} />
                          Message seller
                        </button>
                        {item.viewer?.canReserve && (
                          <form
                            className="stack"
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
                            <fieldset className="radio-cards">
                              <legend>Payment method</legend>
                              <label className="radio-card">
                                <input type="radio" name="paymentMethod" value="OFFLINE" defaultChecked />
                                <span>
                                  <strong>Pay directly on campus (offline)</strong>
                                  <small>Recorded as buyer and seller acknowledgments only.</small>
                                </span>
                              </label>
                              <label className="radio-card">
                                <input type="radio" name="paymentMethod" value="ONLINE_TEST" />
                                <span>
                                  <strong>Razorpay Test Mode</strong>
                                  <small>Simulated online checkout — no real money charged.</small>
                                </span>
                              </label>
                            </fieldset>
                            <p className="listing-card__note">
                              Offline payments are settled directly between students. Razorpay Test Mode never
                              charges real funds.
                            </p>
                            <button className="button primary button--block reserve-button" disabled={a.busy}>
                              Reserve for {money(item.priceMinor)}
                            </button>
                          </form>
                        )}
                        {!item.viewer?.canReserve && (
                          <p className="listing-card__note">
                            This listing is not currently reservable from your account.
                          </p>
                        )}
                      </div>
                      <div className="panel panel--soft stack">
                        <h2>Safety and reporting</h2>
                        <ReportForm targetType="LISTING" targetId={id} />
                        {item.seller?.id && <ReportForm targetType="USER" targetId={item.seller.id} />}
                      </div>
                    </>
                  )}
                </div>
              </div>
              {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}
              <ConfirmDialog
                open={!!confirmState}
                title={confirmState?.title}
                description={confirmState?.description}
                confirmLabel={confirmState?.confirmLabel}
                tone={confirmState?.tone}
                busy={a.busy}
                onCancel={() => setConfirmState(null)}
                onConfirm={async () => {
                  const fn = confirmState?.onConfirm;
                  setConfirmState(null);
                  await fn?.();
                }}
              />
            </>
          );
        }}
      </Data>
    </Shell>
  );
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((part) => part[0]).join('') || 'CC').toUpperCase();
}

export function Editor() {
  const { id } = useParams(),
    state = useData(id ? `/listings/${id}` : null),
    categories = useData('/categories'),
    a = useAction(),
    navigate = useNavigate();
  const item = state.data;
  const [preview, setPreview] = useState(null),
    [removePhoto, setRemovePhoto] = useState(null),
    [dirty, setDirty] = useState(false),
    [form, setForm] = useState({
      title: '',
      description: '',
      categoryId: '',
      condition: '',
      price: '',
    }),
    hydratedId = useRef(null),
    uploadKey = useRef(null);
  useEffect(() => {
    if (!item || hydratedId.current === item.id) return;
    hydratedId.current = item.id;
    setForm({
      title: item.title ?? '',
      description: item.description ?? '',
      categoryId: item.category?.id ?? '',
      condition: item.condition ?? '',
      price: item.priceMinor
        ? `${Math.floor(item.priceMinor / 100)}.${String(item.priceMinor % 100).padStart(2, '0')}`
        : '',
    });
    setDirty(false);
  }, [item]);
  useEffect(() => {
    if (!id) hydratedId.current = null;
  }, [id]);
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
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
  const updateField = (name) => (e) => {
    const val = e.target.value;
    setForm((prev) => ({ ...prev, [name]: val }));
    setDirty(true);
  };
  return (
    <Shell>
      <Breadcrumbs
        items={[
          { to: '/mine', label: 'My listings' },
          { label: id ? 'Edit listing' : 'Sell an item' },
        ]}
      />
      <div className="page-head">
        <div>
          <p className="eyebrow">{id ? 'Manage listing' : 'Start selling'}</p>
          <h1>{id ? 'Edit listing' : 'Sell an item'}</h1>
          <p className="lede">
            Add clear details and photos. New and edited listings go through moderation before they appear
            on the marketplace.
          </p>
        </div>
        {item && (
          <div className="page-head__actions">
            <Link className="button" to={`/items/${id}`}>
              View listing
            </Link>
          </div>
        )}
      </div>

      {item && (
        <div className="panel panel--soft status-panel" style={{ marginTop: 0 }}>
          <div className="actions-row">
            <StatusBadge status={item.status} />
            {dirty && <span className="muted">Unsaved changes</span>}
          </div>
          {item.moderation && (
            <p
              className={
                item.status === 'REJECTED' ? 'form-error' : 'listing-card__note'
              }
              role={item.status === 'REJECTED' ? 'alert' : undefined}
            >
              {item.status === 'REJECTED' && item.moderation.reason
                ? `Changes requested: ${item.moderation.reason}`
                : `Latest review: ${item.moderation.action.toLowerCase()}${
                    item.moderation.reason ? ` — ${item.moderation.reason}` : ''
                  }`}
            </p>
          )}
        </div>
      )}

      <div className="editor-layout">
        <form
          className="panel editor-form"
          onSubmit={(e) => {
            e.preventDefault();
            const values = { ...form };
            a.run(async () => {
              const price = values.price.trim();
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
              setDirty(false);
              if (id) state.reload();
              else navigate(`/edit/${saved.id}`);
              a.setMessage('Listing saved.');
            });
          }}
        >
          <h2>Listing details</h2>
          <label>
            Title
            <input
              name="title"
              maxLength="120"
              placeholder="e.g. Calculus textbook (Semester 3)…"
              value={form.title}
              onChange={updateField('title')}
            />
          </label>
          <label>
            Description
            <textarea
              name="description"
              maxLength="3000"
              placeholder="Condition, edition, what’s included, and a good pickup spot on campus…"
              value={form.description}
              onChange={updateField('description')}
            />
          </label>
          <div className="field-row">
            <label>
              Category
              <select name="categoryId" value={form.categoryId} onChange={updateField('categoryId')}>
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
              <select name="condition" value={form.condition} onChange={updateField('condition')}>
                <option value="">Select condition</option>
                {['LIKE_NEW', 'GOOD', 'FAIR', 'POOR'].map((c) => (
                  <option key={c} value={c}>
                    {prettyCondition(c)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="field-row">
            <label>
              Price (INR)
              <input
                name="price"
                inputMode="decimal"
                placeholder="e.g. 450"
                value={form.price}
                onChange={updateField('price')}
              />
            </label>
          </div>
          <p className="form-hint">
            Save your draft before uploading photos. Changes to a published listing require another review.
          </p>
          <div className="actions-row">
            <button type="submit" className="button primary" disabled={a.busy}>
              Save listing
            </button>
          </div>
        </form>

        <div className="editor-side">
          {item ? (
            <>
              <section className="panel">
                <div className="panel__head">
                  <h2>Photos</h2>
                  <span className="muted">{item.images.length} uploaded</span>
                </div>
                {item.images.length ? (
                  <div className="image-grid">
                    {item.images.map((i, index) => (
                      <div className="image-card" key={i.publicId}>
                        <Photo url={i.secureUrl} title={item.title} />
                        <div className="image-card__actions">
                          <button
                            type="button"
                            className="button button--danger button--sm"
                            disabled={a.busy}
                            onClick={() => setRemovePhoto({ image: i, index })}
                          >
                            <Icon name="trash" size={13} />
                            Remove photo {index + 1}
                          </button>
                          {index > 0 && (
                            <button
                              type="button"
                              className="button button--sm"
                              disabled={a.busy}
                              onClick={() =>
                                a.run(async () => {
                                  const ids = item.images.map((img) => img.publicId);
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
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty-state">
                    <span className="empty-state__icon">
                      <Icon name="camera" size={20} />
                    </span>
                    <p>No photos yet. Upload a clear photo so buyers know what to expect.</p>
                  </div>
                )}
              </section>

              <section className="panel">
                <div className="panel__head">
                  <h2>Add a photo</h2>
                </div>
                <form
                  className="upload-form"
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
                          (file.size > 5242880 ||
                            !['image/png', 'image/webp', 'image/jpeg'].includes(file.type))
                        ) {
                          e.target.value = '';
                          setPreview(null);
                          a.setMessage('Select a JPEG, PNG or WebP up to 5 MB.');
                        } else setPreview(file ? URL.createObjectURL(file) : null);
                      }}
                    />
                  </label>
                  {preview && (
                    <img className="photo" src={preview} width={640} height={480} alt="Selected upload preview" />
                  )}
                  <p className="upload-note">JPEG, PNG or WebP, up to 5 MB. Photos are stored privately.</p>
                  <button type="submit" className="button primary" disabled={a.busy}>
                    Upload photo
                  </button>
                </form>
              </section>

              <section className="panel panel--soft">
                <h2>Ready for review?</h2>
                <p className="lede" style={{ marginTop: '0.4rem' }}>
                  Submit this listing for moderation when the details and photos are complete.
                </p>
                <button
                  type="button"
                  className="button primary button--block"
                  style={{ marginTop: '0.85rem' }}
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
              </section>

              <ReviewHistory
                key={id}
                listingId={id}
                refresh={`${item.version ?? 0}-${item.updatedAt ?? ''}-${item.moderation?.action ?? ''}`}
              />
            </>
          ) : (
            <section className="panel panel--soft">
              <h2>Selling tips</h2>
              <ul className="trust-list" style={{ marginTop: '0.85rem' }}>
                <li>
                  <Icon name="camera" size={17} />
                  Use natural light and a plain background for your main photo.
                </li>
                <li>
                  <Icon name="tag" size={17} />
                  Mention edition, condition and any missing parts in the description.
                </li>
                <li>
                  <Icon name="shield" size={17} />
                  Keep conversations and reservations inside Campus Cart.
                </li>
              </ul>
            </section>
          )}
        </div>
      </div>
      {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}
      <ConfirmDialog
        open={!!removePhoto}
        title={`Remove photo ${(removePhoto?.index ?? 0) + 1}?`}
        description="This photo will be removed from your listing and scheduled for cleanup."
        confirmLabel="Remove photo"
        tone="danger"
        busy={a.busy}
        onCancel={() => setRemovePhoto(null)}
        onConfirm={async () => {
          const target = removePhoto;
          setRemovePhoto(null);
          await a.run(async () => {
            await api(
              `${target.image.secureUrl.replace('/api/v1/media', '')}?expectedVersion=${item.version}`,
              { method: 'DELETE' },
            );
            state.reload();
          });
        }}
      />
    </Shell>
  );
}

export function Orders() {
  const { side, id } = useParams();
  const [params, setParams] = useSearchParams();
  const [eventPage, setEventPage] = useState(1);
  const [confirmAction, setConfirmAction] = useState(null);
  const [disputeOpen, setDisputeOpen] = useState(false);
  useEffect(() => setEventPage(1), [id]);
  const validSide = id || ['buying', 'selling'].includes(side);
  const orderQuery = new URLSearchParams(params);
  if (side) orderQuery.set('side', side);
  const state = useData(!validSide ? null : id ? `/orders/${id}` : `/me/orders?${orderQuery}`, !id),
    events = useData(id ? `/orders/${id}/events?page=${eventPage}&limit=20` : null, true),
    a = useAction(),
    navigate = useNavigate();
  if (!validSide)
    return (
      <Shell>
        <div className="empty-state">
          <strong>Page not found</strong>
          <p>Choose buying or selling orders to continue.</p>
          <div className="button-row">
            <Link className="button primary" to="/orders/buying">
              Buying orders
            </Link>
            <Link className="button" to="/orders/selling">
              Selling orders
            </Link>
          </div>
        </div>
      </Shell>
    );
  return (
    <Shell>
      {id && (
        <Breadcrumbs
          items={[
            { to: '/orders/buying', label: 'Orders' },
            { label: state.data?.itemSnapshot?.title || 'Order details' },
          ]}
        />
      )}
      <div className="page-head">
        <div>
          <p className="eyebrow">Orders</p>
          <h1>{id ? 'Order details' : side === 'buying' ? 'Buying orders' : 'Selling orders'}</h1>
          <p className="lede">
            {id
              ? 'Follow the reservation, payment acknowledgments and handoff in one place.'
              : 'Track reservations, payments and handoffs for your orders.'}
          </p>
        </div>
        {id && (
          <div className="page-head__actions">
            <Link className="button" to="/orders/buying">
              Buying orders
            </Link>
            <Link className="button" to="/orders/selling">
              Selling orders
            </Link>
          </div>
        )}
      </div>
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
                <option key={v} value={v}>
                  {v.replaceAll('_', ' ')}
                </option>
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
          <div className="filter-actions">
            <button type="button" className="button" onClick={() => setParams({})}>
              Clear filters
            </button>
            <button className="button primary">Apply filters</button>
          </div>
        </form>
      )}
      <Data state={state}>
        {(data) =>
          id ? (
            <div className="order-layout">
              <div className="order-main">
                <section className="panel order-hero">
                  <div className="detail-meta">
                    <StatusBadge status={data.status} />
                    <span className="eyebrow">
                      {data.paymentMethod === 'OFFLINE' ? 'Offline payment' : 'Razorpay Test Mode'}
                    </span>
                  </div>
                  <h2>{data.itemSnapshot.title}</h2>
                  <p className="order-status">
                    Order: <strong>{data.status}</strong>
                  </p>
                  <p className="order-meta">
                    <span className="tabular">{money(data.amountMinor)}</span>
                    <span>·</span>
                    <span>Payment: {prettyStatus(data.paymentStatus)}</span>
                  </p>
                  <p className="order-note">
                    {data.paymentMethod === 'OFFLINE'
                      ? 'Arrange payment directly with the other student. Campus Cart records buyer and seller acknowledgments only — the platform does not process or verify offline payments.'
                      : 'Razorpay Test Mode — no real funds are charged or sent to the seller. Online checkout is simulated for testing only.'}
                  </p>
                  <dl className="order-facts">
                    <div>
                      <dt>Buyer</dt>
                      <dd>{data.buyer.name}</dd>
                    </div>
                    <div>
                      <dt>Seller</dt>
                      <dd>{data.seller.name}</dd>
                    </div>
                    <div>
                      <dt>Reservation deadline</dt>
                      <dd>{new Date(data.reservation.expiresAt).toLocaleString()}</dd>
                    </div>
                    <div>
                      <dt>Payment status</dt>
                      <dd>{prettyStatus(data.paymentStatus)}</dd>
                    </div>
                  </dl>
                  <div className="actions-row" style={{ marginTop: '0.9rem' }}>
                    <button
                      type="button"
                      className="button"
                      disabled={a.busy}
                      onClick={() =>
                        a.run(async () => {
                          const c = await a.write('/conversations', {
                            orderId: id,
                            listingId: data.listingId,
                          });
                          navigate(`/messages/${c.id}`);
                        })
                      }
                    >
                      <Icon name="message" size={15} />
                      Open order conversation
                    </button>
                  </div>
                </section>

                {data.paymentMethod === 'OFFLINE' && (
                  <section className="panel">
                    <div className="panel__head">
                      <h2>Offline payment & handoff</h2>
                    </div>
                    <dl className="offline-checklist">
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
                  </section>
                )}

                <details className="panel order-history" open>
                  <summary
                    onClick={() => {
                      if (!events.data) events.reload();
                    }}
                  >
                    <Icon name="clock" size={15} />
                    Order history
                  </summary>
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
                        <div className="button-row">
                          {meta.hasMore && (
                            <button
                              type="button"
                              className="button button--sm"
                              onClick={() => setEventPage((meta.page ?? eventPage) + 1)}
                            >
                              Older events
                            </button>
                          )}
                          {(meta.page ?? eventPage) > 1 && (
                            <button
                              type="button"
                              className="button button--sm"
                              onClick={() => setEventPage(1)}
                            >
                              Latest events
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </Data>
                </details>
              </div>

              <aside className="order-side">
                <section className="panel order-actions">
                  <h2>Next steps</h2>
                  {data.permittedActions.length ? (
                    <div className="button-row">
                      {data.permittedActions.map((action) => (
                        <button
                          type="button"
                          key={action}
                          className={`button ${action === 'payment/checkout' ? 'primary' : action === 'cancel' ? 'button--danger' : ''}`.trim()}
                          disabled={a.busy}
                          onClick={() => {
                            if (action === 'request-review') {
                              setDisputeOpen(true);
                              return;
                            }
                            setConfirmAction(action);
                          }}
                        >
                          {action === 'payment/checkout'
                            ? 'Pay in Razorpay Test Mode'
                            : action.split('/').pop().replaceAll('-', ' ')}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No actions are available for your account right now.</p>
                  )}
                  <button type="button" className="button button--block" onClick={state.reload}>
                    <Icon name="clock" size={15} />
                    Refresh status
                  </button>
                  {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}
                </section>
                <ConfirmDialog
                  open={!!confirmAction}
                  title={`Confirm ${confirmAction?.replaceAll('/', ' ').replaceAll('-', ' ') ?? ''}?`}
                  description="This updates the order state immediately on the server."
                  confirmLabel="Confirm"
                  tone={confirmAction === 'cancel' ? 'danger' : 'primary'}
                  busy={a.busy}
                  onCancel={() => setConfirmAction(null)}
                  onConfirm={async () => {
                    const action = confirmAction;
                    setConfirmAction(null);
                    await a.run(async () => {
                      if (action === 'payment/checkout')
                        a.setMessage(await openCheckout(data, a.write));
                      else await a.write(`/orders/${id}/${action}`, {});
                      state.reload();
                    });
                  }}
                />
                <ReasonDialog
                  open={disputeOpen}
                  title="Request order review"
                  description="Describe the issue clearly so a campus administrator can review this order."
                  label="Dispute details"
                  placeholder="What went wrong with payment or handoff…"
                  confirmLabel="Request review"
                  tone="danger"
                  maxLength={2000}
                  busy={a.busy}
                  onCancel={() => setDisputeOpen(false)}
                  onConfirm={async (description) => {
                    setDisputeOpen(false);
                    await a.run(async () => {
                      await a.write(`/orders/${id}/request-review`, {
                        reasonCode: 'ORDER_DISPUTE',
                        description,
                      });
                      state.reload();
                    });
                  }}
                />
                <section className="panel panel--soft">
                  <h2>Payment safety</h2>
                  <p className="listing-card__note" style={{ marginTop: '0.45rem' }}>
                    Online checkout is Razorpay Test Mode only. Offline payments are settled directly
                    between students and are never verified by the platform.
                  </p>
                </section>
              </aside>
            </div>
          ) : data.data.length ? (
            <>
              <div className="order-list">
                {data.data.map((o) => (
                  <article className="order-row" key={o.id}>
                    <div>
                      <h2>
                        <Link to={`/order/${o.id}`}>{o.itemSnapshot.title}</Link>
                      </h2>
                      <p className="order-row__meta">
                        <span>{money(o.amountMinor)}</span>
                        <StatusBadge status={o.status} />
                        <StatusBadge status={o.paymentStatus} tone={statusTone(o.paymentStatus)} />
                      </p>
                    </div>
                    <Link className="button button--sm" to={`/order/${o.id}`}>
                      Open order
                      <Icon name="arrowRight" size={14} />
                    </Link>
                  </article>
                ))}
              </div>
              <div className="pagination">
                <span>Showing {data.data.length} orders</span>
                <div className="button-row">
                  {(data.meta.page ?? 1) > 1 && (
                    <button
                      type="button"
                      className="button button--sm"
                      onClick={() => {
                        const q = new URLSearchParams(params);
                        q.delete('page');
                        setParams(q);
                      }}
                    >
                      Latest orders
                    </button>
                  )}
                  {data.meta.hasMore && (
                    <button
                      type="button"
                      className="button button--sm"
                      onClick={() => {
                        const q = new URLSearchParams(params);
                        q.set('page', String((data.meta.page ?? 1) + 1));
                        setParams(q);
                      }}
                    >
                      Older orders
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state">
              <span className="empty-state__icon">
                <Icon name="receipt" size={20} />
              </span>
              <strong>No orders yet</strong>
              <p>
                {side === 'selling'
                  ? 'Orders from buyers will appear here once someone reserves one of your listings.'
                  : 'Reserve a listing from the marketplace to start an order.'}
              </p>
              {side !== 'selling' && (
                <Link className="button primary" to="/market">
                  Browse marketplace
                </Link>
              )}
            </div>
          )
        }
      </Data>
      {a.message && !id && <StatusMessage>{a.message}</StatusMessage>}
    </Shell>
  );
}
