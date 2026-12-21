import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { AccountForm, Dashboard } from './Account.jsx';
import { Listings, Detail, Editor, Orders } from './Marketplace.jsx';
import { Community } from './Community.jsx';
import { Administration, MyReports } from './Administration.jsx';
import './style.css';

function ServiceStatus() {
  const [status, setStatus] = useState('Checking connection…');
  const [attempt, setAttempt] = useState(0);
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
  return (
    <aside>
      <span role="status">{status}</span>
      {status === 'Service unavailable' && (
        <button
          onClick={() => {
            setStatus('Checking connection…');
            setAttempt((n) => n + 1);
          }}
        >
          Retry connection
        </button>
      )}
    </aside>
  );
}
function Landing() {
  return (
    <>
      <header>
        <strong>Campus Cart</strong>
        <span>TCET community</span>
      </header>
      <main>
        <p className="eyebrow">The campus marketplace</p>
        <h1>
          Second-hand finds.
          <br />
          Right on campus.
        </h1>
        <p className="intro">
          A place for TCET students to buy and sell pre-owned books, electronics and everyday essentials.
        </p>
        <nav>
          <Link className="primary" to="/browse">Browse products</Link>
          <Link to="/register">
            Create student account
          </Link>
          <Link to="/login">Log in</Link>
        </nav>
        <section aria-label="How Campus Cart works">
          {[
            [
              '01',
              'Browse without an account',
              'Explore available items and photos. Sign up with your college email when you want to buy or sell.',
            ],
            ['02', 'Buy or sell', 'Find an item or list your own using the same student account.'],
            ['03', 'Arrange a handoff', 'Talk with the other student and arrange collection on campus.'],
          ].map(([n, title, body]) => (
            <article key={n}>
              <span>{n}</span>
              <h2>{title}</h2>
              <p>{body}</p>
            </article>
          ))}
        </section>
      </main>
      <footer>
        <span>Campus Cart · Closed testing</span>
        <ServiceStatus />
      </footer>
    </>
  );
}
function App() {
  const location = useLocation();
  return (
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
      {['dashboard', 'categories', 'users', 'reports', 'orders', 'payment-events', 'audit-logs'].map((v) => (
        <Route key={v} path={`/admin/${v}`} element={<Administration view={v} key={v} />} />
      ))}
      <Route path="/order/:id" element={<Orders />} />
      <Route path="/orders/:side" element={<Orders />} />
      <Route path="/:page" element={<AccountForm key={location.pathname} />} />
    </Routes>
  );
}
createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <App />
  </BrowserRouter>,
);
