import React, { Suspense, lazy, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import '@fontsource-variable/manrope/index.css';
import '@fontsource-variable/fraunces/full.css';
import '@fontsource-variable/fraunces/full-italic.css';
import { Brand, Icon, Spinner } from './components/ui.jsx';
import './style.css';

const AccountForm = lazy(() => import('./pages/Account.jsx').then((m) => ({ default: m.AccountForm })));
const Dashboard = lazy(() => import('./pages/Account.jsx').then((m) => ({ default: m.Dashboard })));
const Listings = lazy(() => import('./pages/Marketplace.jsx').then((m) => ({ default: m.Listings })));
const Detail = lazy(() => import('./pages/Marketplace.jsx').then((m) => ({ default: m.Detail })));
const Editor = lazy(() => import('./pages/Marketplace.jsx').then((m) => ({ default: m.Editor })));
const Orders = lazy(() => import('./pages/Marketplace.jsx').then((m) => ({ default: m.Orders })));
const Community = lazy(() => import('./pages/Community.jsx').then((m) => ({ default: m.Community })));
const Administration = lazy(() =>
  import('./pages/Administration.jsx').then((m) => ({ default: m.Administration })),
);
const AdminOrderDetail = lazy(() =>
  import('./pages/Administration.jsx').then((m) => ({ default: m.AdminOrderDetail })),
);
const MyReports = lazy(() => import('./pages/Administration.jsx').then((m) => ({ default: m.MyReports })));

function PageLoader() {
  return (
    <div className="page-state" role="status">
      <div className="page-state__card">
        <Spinner label="" />
        <p>Loading page…</p>
      </div>
    </div>
  );
}

function pageTitle(pathname) {
  if (pathname === '/') return 'Campus Cart · TCET';
  if (pathname.startsWith('/browse')) return 'Browse products · Campus Cart';
  if (pathname.startsWith('/market')) return 'Marketplace · Campus Cart';
  if (pathname.startsWith('/sell')) return 'Sell an item · Campus Cart';
  if (pathname.startsWith('/edit/')) return 'Edit listing · Campus Cart';
  if (pathname.startsWith('/items/')) return 'Listing details · Campus Cart';
  if (pathname.startsWith('/mine')) return 'My listings · Campus Cart';
  if (pathname.startsWith('/wishlist')) return 'Wishlist · Campus Cart';
  if (pathname.startsWith('/orders/') || pathname.startsWith('/order/')) return 'Orders · Campus Cart';
  if (pathname.startsWith('/messages')) return 'Messages · Campus Cart';
  if (pathname.startsWith('/notifications')) return 'Notifications · Campus Cart';
  if (pathname.startsWith('/reports')) return 'My reports · Campus Cart';
  if (pathname.startsWith('/account')) return 'Account · Campus Cart';
  if (pathname.startsWith('/admin/orders/')) return 'Order review · Admin · Campus Cart';
  if (pathname.startsWith('/admin/dashboard')) return 'Analytics · Admin · Campus Cart';
  if (pathname.startsWith('/admin/listings/')) return 'Listing review · Admin · Campus Cart';
  if (pathname.startsWith('/admin/listings')) return 'Listings · Admin · Campus Cart';
  if (pathname.startsWith('/admin/categories')) return 'Categories · Admin · Campus Cart';
  if (pathname.startsWith('/admin/users')) return 'Students · Admin · Campus Cart';
  if (pathname.startsWith('/admin/reports')) return 'Reports · Admin · Campus Cart';
  if (pathname.startsWith('/admin/orders')) return 'Orders · Admin · Campus Cart';
  if (pathname.startsWith('/admin/payment-events')) return 'Payment events · Admin · Campus Cart';
  if (pathname.startsWith('/admin/audit-logs')) return 'Audit logs · Admin · Campus Cart';
  if (pathname.startsWith('/admin')) return 'Administration · Campus Cart';
  if (pathname === '/login') return 'Log in · Campus Cart';
  if (pathname === '/register') return 'Create student account · Campus Cart';
  if (pathname === '/verify-email') return 'Verify email · Campus Cart';
  if (pathname === '/forgot-password') return 'Recover account · Campus Cart';
  if (pathname === '/reset-password') return 'Reset password · Campus Cart';
  return 'Campus Cart · TCET';
}

function ServiceStatus() {
  const [status, setStatus] = React.useState('Checking connection…');
  const [attempt, setAttempt] = React.useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/health/ready', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok || (await response.json()).data?.status !== 'ready') throw Error();
        setStatus('Service connected');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('Service unavailable');
      });
    return () => controller.abort();
  }, [attempt]);
  const tone = status === 'Service connected' ? 'ready' : status === 'Service unavailable' ? 'down' : '';
  return (
    <span className="service-pill">
      <span className="service-pill__status">
        <span className={`service-pill__dot ${tone ? `service-pill__dot--${tone}` : ''}`.trim()} aria-hidden="true" />
        <span role="status">{status}</span>
      </span>
      {status === 'Service unavailable' && (
        <button
          type="button"
          className="button--sm"
          onClick={() => {
            setStatus('Checking connection…');
            setAttempt((n) => n + 1);
          }}
        >
          Retry connection
        </button>
      )}
    </span>
  );
}

const steps = [
  {
    number: '01',
    icon: 'compass',
    title: 'Browse without an account',
    body: 'Explore available items and photos. Sign up with your college email when you want to buy or sell.',
  },
  {
    number: '02',
    icon: 'tag',
    title: 'Buy or sell',
    body: 'Find an item or list your own using the same student account — no separate buyer and seller profiles.',
  },
  {
    number: '03',
    icon: 'users',
    title: 'Arrange a handoff',
    body: 'Talk with the other student and arrange collection on campus. Online checkout stays in test mode.',
  },
];

function Landing() {
  return (
    <div className="landing">
      <header className="landing-header">
        <div className="container landing-header__inner">
          <Brand tagline="TCET student marketplace" />
          <div className="landing-header__right">
            <span className="campus-pill">
              <span className="campus-pill__dot" aria-hidden="true" />
              TCET community
            </span>
            <Link className="button button--sm" to="/browse">
              Browse
            </Link>
            <Link className="button button--sm primary" to="/login">
              Log in
            </Link>
          </div>
        </div>
      </header>

      <main className="landing__main">
        <div className="container hero-wrap">
          <section className="hero" aria-labelledby="hero-title">
            <div className="hero__content">
              <p className="eyebrow">The campus marketplace</p>
              <h1 id="hero-title">
                Second-hand finds.
                <br />
                <em>Right on campus.</em>
              </h1>
              <p className="intro">
                A place for TCET students to buy and sell pre-owned books, electronics and everyday
                essentials — with verified college accounts and clear handoffs.
              </p>
              <div className="hero__actions">
                <Link className="button button--light" to="/browse">
                  Browse products
                  <Icon name="arrowRight" size={17} />
                </Link>
                <Link className="button button--ghost-light" to="/register">
                  Create student account
                </Link>
              </div>
              <ul className="hero__trust">
                <li>
                  <Icon name="shield" size={15} />
                  Verified @tcetmumbai.in accounts
                </li>
                <li>
                  <Icon name="check" size={15} />
                  Reviewed listings
                </li>
                <li>
                  <Icon name="lock" size={15} />
                  Razorpay Test Mode only
                </li>
              </ul>
            </div>

            <div className="hero__art" aria-hidden="true">
              <span className="hero-orbit" />
              <div className="hero-card">
                <div className="hero-card__top">
                  <span>Campus pick</span>
                  <span>Books</span>
                </div>
                <span className="hero-card__icon">
                  <Icon name="bookmark" size={26} />
                </span>
                <div className="hero-card__title">Calculus textbook</div>
                <p className="hero-card__text">Good condition · Semester 3 · Collected at TCET</p>
                <div className="hero-card__chips">
                  <span>₹320</span>
                  <span>Engineering</span>
                  <span>Good</span>
                </div>
              </div>
              <div className="hero-float hero-float--top">
                <Icon name="shield" size={16} />
                <span>Verified college email</span>
              </div>
              <div className="hero-float hero-float--bottom">
                <Icon name="users" size={16} />
                <span>Student-to-student handoff</span>
              </div>
            </div>
          </section>
        </div>

        <section className="landing-steps" aria-labelledby="how-title">
          <div className="container">
            <div className="section-heading">
              <div>
                <p className="eyebrow">How it works</p>
                <h2 id="how-title">From spare shelf to someone&rsquo;s next semester.</h2>
              </div>
              <p>
                One verified account works for both buying and selling, so students can clear out
                what they no longer need and find what they do.
              </p>
            </div>
            <div className="steps-grid">
              {steps.map((step) => (
                <article className="step-card" key={step.number}>
                  <div className="step-card__top">
                    <span className="step-card__num">{step.number}</span>
                    <span className="step-card__icon">
                      <Icon name={step.icon} size={19} />
                    </span>
                  </div>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="landing-trust" aria-labelledby="trust-title">
          <div className="container">
            <div className="trust-panel">
              <div>
                <p className="eyebrow">Campus-first safety</p>
                <h2 id="trust-title">Built for the TCET community, not the whole internet.</h2>
                <p>
                  Listings are reviewed before they go live, contact details are shared only when a
                  student chooses to share them, and payments stay explicit about what is real.
                </p>
              </div>
              <ul className="trust-list">
                <li>
                  <Icon name="shield" size={18} />
                  Student accounts are tied to a verified college email domain.
                </li>
                <li>
                  <Icon name="check" size={18} />
                  Every new or edited listing passes through moderation before appearing on the
                  marketplace.
                </li>
                <li>
                  <Icon name="receipt" size={18} />
                  Online checkout is labelled Razorpay Test Mode — no real funds are charged or
                  settled.
                </li>
                <li>
                  <Icon name="users" size={18} />
                  Offline payments are arranged directly between buyer and seller and recorded as
                  acknowledgments only.
                </li>
              </ul>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="container landing-footer__inner">
          <span className="landing-footer__brand">
            <strong>Campus Cart</strong>
            <span>Closed testing for TCET students</span>
          </span>
          <ServiceStatus />
        </div>
      </footer>
    </div>
  );
}

function App() {
  const location = useLocation();
  const initial = useRef(true);
  useEffect(() => {
    document.title = pageTitle(location.pathname);
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (initial.current) {
      initial.current = false;
      return;
    }
    const main = document.getElementById('main-content');
    if (main) main.focus({ preventScroll: true });
  }, [location.pathname]);
  return (
    <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/account" element={<Dashboard />} />
        <Route path="/browse" element={<Listings scope="guest" />} />
        <Route path="/browse/:id" element={<Detail guest />} />
        {Object.entries({
          '/market': 'market',
          '/mine': 'mine',
          '/wishlist': 'wishlist',
          '/admin/listings': 'admin',
        }).map(([path, scope]) => (
          <Route key={path} path={path} element={<Listings scope={scope} />} />
        ))}
        <Route path="/sell" element={<Editor />} />
        <Route path="/edit/:id" element={<Editor />} />
        <Route path="/items/:id" element={<Detail />} />
        <Route path="/admin/listings/:id" element={<Detail admin />} />
        <Route path="/messages" element={<Community />} />
        <Route path="/messages/:id" element={<Community />} />
        <Route path="/notifications" element={<Community inbox />} />
        <Route path="/reports" element={<MyReports />} />
        <Route path="/reports/:id" element={<MyReports />} />
        <Route path="/admin/orders/:id" element={<AdminOrderDetail />} />
        {['dashboard', 'categories', 'users', 'reports', 'orders', 'payment-events', 'audit-logs'].map((v) => (
          <Route key={v} path={`/admin/${v}`} element={<Administration view={v} key={v} />} />
        ))}
        <Route path="/order/:id" element={<Orders />} />
        <Route path="/orders/:side" element={<Orders />} />
        <Route path="/:page" element={<AccountForm key={location.pathname} />} />
      </Routes>
    </Suspense>
  );
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
