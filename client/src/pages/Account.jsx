import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, restore, signIn, signOut } from '../lib/api.js';
import { formatDate } from '../lib/format.js';
import { Brand, Icon, Spinner, StatusBadge, StatusMessage } from '../components/ui.jsx';
import { ConfirmDialog } from '../components/Dialog.jsx';
import { Photo, Shell, useData } from './Marketplace.jsx';

const pages = {
  register: ['Create student account', 'name', 'email', 'password', 'passwordConfirmation', 'acceptTerms'],
  login: ['Log in', 'email', 'password'],
  'verify-email': ['Verify your email', 'password'],
  'resend-verification': ['Request a verification email', 'email'],
  'forgot-password': ['Recover your account', 'email'],
  'reset-password': ['Set a new password', 'password', 'passwordConfirmation'],
};
const labels = {
  name: 'Full name',
  email: 'College email',
  password: 'Password',
  passwordConfirmation: 'Confirm password',
  acceptTerms: 'I accept the closed-test terms and privacy notice.',
};
const pageIntros = {
  register: 'Use your TCET college email to join the student marketplace.',
  login: 'Welcome back. Log in to buy, sell and manage your orders.',
  'verify-email': 'Enter your password to confirm your college email address.',
  'resend-verification': 'Enter your college email and we will send a fresh verification link.',
  'forgot-password': 'Enter your college email and we will send password reset instructions.',
  'reset-password': 'Choose a new password for your Campus Cart account.',
};
const passwordHint =
  'Use at least 8 characters, including an uppercase letter, a number, and a special character (such as ! or #). Maximum: 72 UTF-8 bytes.';
const newPasswordProps = {
  pattern: String.raw`(?=.*\p{Lu})(?=.*\p{Nd})(?=.*[\p{P}\p{S}]).{8,}`,
  title: passwordHint,
  'aria-describedby': 'password-rules',
};

export function AccountForm() {
  const { page } = useParams();
  const navigate = useNavigate();
  const spec = pages[page];
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState('success');
  const [showPassword, setShowPassword] = useState(false);
  const options = useData(page === 'register' ? '/auth/registration-options' : null);
  const createsPassword = ['register', 'reset-password'].includes(page);
  const needsToken = ['verify-email', 'reset-password'].includes(page);
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token'));
  const missingToken = needsToken && !token;
  useEffect(() => {
    if (location.hash) history.replaceState(history.state, '', location.pathname);
  }, []);
  if (!spec)
    return (
      <main className="page-state">
        <div className="page-state__card">
          <span className="empty-state__icon">
            <Icon name="compass" size={22} />
          </span>
          <h1>Page not found</h1>
          <p className="muted">That page does not exist on Campus Cart.</p>
          <Link className="button primary" to="/">
            Back to home
          </Link>
        </div>
      </main>
    );
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (createsPassword && fields.password !== fields.passwordConfirmation) {
      setMessageTone('error');
      setMessage('The passwords do not match.');
      form.elements.passwordConfirmation.focus();
      return;
    }
    if (page === 'register') fields.acceptTerms = !!fields.acceptTerms;
    if (['verify-email', 'reset-password'].includes(page)) fields.token = token;
    setBusy(true);
    setMessage('');
    try {
      if (page === 'login') {
        await signIn(fields);
        const next = new URLSearchParams(location.search).get('next');
        navigate(next === '/sell' || /^\/items\/[a-f0-9]{24}$/.test(next ?? '') ? next : '/account');
      } else {
        await api(`/auth/${page}`, { method: 'POST', body: fields });
        form.reset();
        setMessageTone('success');
        setMessage(
          {
            register:
              'Registration request accepted. Check your college inbox for verification instructions. If you already verified your account, log in.',
            'verify-email': 'Email verified. You can now log in.',
            'reset-password': 'Password changed. Log in again.',
          }[page] ?? 'Request accepted. Check your college mailbox for an eligible account.',
        );
      }
    } catch (err) {
      setMessageTone('error');
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-panel" aria-labelledby="auth-title">
          <Link to="/" className="auth-brand" aria-label="Campus Cart home">
            <Brand tagline="TCET student marketplace" />
          </Link>
          <p className="eyebrow">{createsPassword ? 'Join the marketplace' : 'Student account'}</p>
          <h1 id="auth-title">{spec[0]}</h1>
          <p className="auth-lede">{pageIntros[page]}</p>
          {missingToken && (
            <div className="error-panel" role="alert" style={{ marginBottom: '1rem' }}>
              <Icon name="alert" size={18} />
              <span>
                This link is missing its security token.{' '}
                <Link to={page === 'verify-email' ? '/resend-verification' : '/forgot-password'}>
                  Request a new {page === 'verify-email' ? 'verification' : 'reset'} email
                </Link>
                .
              </span>
            </div>
          )}
          <form onSubmit={submit} noValidate={false}>
            {spec.slice(1).map((key) => (
              <React.Fragment key={key}>
                {key === 'acceptTerms' ? (
                  <label className="check-field">
                    <input name={key} required type="checkbox" />
                    <span>{labels[key]}</span>
                  </label>
                ) : (
                  <label>
                    {labels[key]}
                    <input
                      name={key}
                      required
                      type={
                        key === 'email'
                          ? 'email'
                          : key.startsWith('password')
                            ? showPassword
                              ? 'text'
                              : 'password'
                            : 'text'
                      }
                      maxLength={key === 'name' ? 100 : 254}
                      {...(createsPassword && key === 'password' && newPasswordProps)}
                      {...(page === 'register' &&
                        key === 'email' &&
                        options.data && { 'aria-describedby': 'college-email-domains' })}
                      autoCapitalize={key === 'email' ? 'none' : undefined}
                      spellCheck={key === 'email' ? false : undefined}
                      autoComplete={
                        key === 'email'
                          ? 'email'
                          : key === 'name'
                            ? 'name'
                            : key.startsWith('password')
                              ? page === 'login' || page === 'verify-email'
                                ? 'current-password'
                                : 'new-password'
                              : undefined
                      }
                    />
                  </label>
                )}
                {page === 'register' && key === 'email' && options.data && (
                  <small id="college-email-domains">
                    Accepted email domains: {options.data.emailDomains.map((d) => `@${d}`).join(', ')}
                  </small>
                )}
                {createsPassword && key === 'password' && <small id="password-rules">{passwordHint}</small>}
              </React.Fragment>
            ))}
            {page === 'register' && (
              <details>
                <summary>Closed-test terms and privacy notice</summary>
                <p>
                  Use only synthetic account details. Your account is stored in the local development
                  database. Online payments are simulated and never charge real funds.
                </p>
              </details>
            )}
            <div className="actions-row">
              {spec.some((key) => key.startsWith('password')) && (
                <button
                  type="button"
                  className="button button--sm"
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  <Icon name={showPassword ? 'lock' : 'info'} size={14} />
                  {showPassword ? 'Hide password' : 'Show password'}
                </button>
              )}
            </div>
            <button className="button primary button--block" disabled={busy} aria-busy={busy}>
              {busy && <Spinner label="" />}
              {spec[0]}
            </button>
          </form>
          <p role="status" className={`form-status form-status--${messageTone}`}>
            {message}
          </p>
          <nav className="auth-links" aria-label="Account help">
            {['login', 'register', 'forgot-password', 'resend-verification']
              .filter((k) => k !== page)
              .map((k) => (
                <Link key={k} to={`/${k}`}>
                  {pages[k][0]}
                </Link>
              ))}
          </nav>
        </section>
        <aside className="auth-aside" aria-hidden="true">
          <div>
            <p className="eyebrow">Campus Cart · TCET</p>
            <h2>Your campus, one cart.</h2>
            <p>
              Buy and sell books, electronics and daily essentials with other TCET students — using one
              verified account.
            </p>
            <ul className="auth-points">
              <li>
                <Icon name="shield" size={17} />
                Verified @tcetmumbai.in student accounts only
              </li>
              <li>
                <Icon name="check" size={17} />
                Listings are reviewed before they go live
              </li>
              <li>
                <Icon name="message" size={17} />
                Chat in-app and arrange a handoff on campus
              </li>
            </ul>
          </div>
          <p className="auth-aside__foot">
            Razorpay Test Mode only during closed testing — no real charges or payouts.
          </p>
        </aside>
      </div>
    </main>
  );
}

function StudentActivity() {
  const activity = useData('/me/dashboard');
  if (activity.loading)
    return (
      <div className="panel loading-panel" role="status">
        <Spinner label="" />
        Loading marketplace activity…
      </div>
    );
  if (activity.error)
    return (
      <div className="error-panel" role="alert">
        <Icon name="alert" size={18} />
        <span>{activity.error}</span>
        <button type="button" className="button--sm" onClick={activity.reload}>
          Retry activity
        </button>
      </div>
    );
  const { buying, selling, unreadConversations, unreadNotifications } = activity.data;
  const orderCounts = (counts, side) => (
    <dl className="stat-list">
      {Object.entries({
        RESERVED: 'Reserved (active)',
        CONFIRMED: 'Confirmed — awaiting handoff',
        REVIEW_REQUIRED: 'Needs review',
        COMPLETED: 'Completed',
        CANCELLED: 'Cancelled',
        EXPIRED: 'Expired',
      }).map(([status, label]) => (
        <div key={status}>
          <dt>{label}</dt>
          <dd>
            <Link to={`/orders/${side}?status=${status}`}>{counts[status] ?? 0}</Link>
          </dd>
        </div>
      ))}
    </dl>
  );
  const activeOrders = (rows, label) => (
    <div role="group" aria-label={label} className="active-orders">
      <h3>{label}</h3>
      {rows?.length ? (
        <ul>
          {rows.map((order) => (
            <li key={order.id}>
              <Link to={`/order/${order.id}`}>{order.title}</Link> · {order.status} ·{' '}
              {order.paymentStatus}
              {order.reservationExpiresAt
                ? ` · reserve by ${formatDate(order.reservationExpiresAt)}`
                : ''}
            </li>
          ))}
        </ul>
      ) : (
        <p>No active reservations or orders.</p>
      )}
    </div>
  );
  return (
    <section aria-label="Marketplace activity" className="panel activity-panel">
      <div className="panel__head">
        <div>
          <p className="eyebrow">Your activity</p>
          <h2>Marketplace activity</h2>
        </div>
      </div>
      <div className="activity-grid">
        <article className="activity-column">
          <h2>
            <Icon name="bag" size={18} />
            Purchases
          </h2>
          {orderCounts(buying.countByStatus, 'buying')}
          <Link className="button button--sm" to="/wishlist">
            <Icon name="bookmark" size={15} />
            Wishlist ({buying.wishlistCount})
          </Link>
          {activeOrders(buying.activeOrders, 'Current buying orders')}
        </article>
        <article className="activity-column">
          <h2>
            <Icon name="tag" size={18} />
            Sales
          </h2>
          {orderCounts(selling.orderCountByStatus, 'selling')}
          <p className="activity-summary">
            Draft listings:{' '}
            <Link to="/mine?status=DRAFT">{selling.listingCountByStatus.DRAFT ?? 0}</Link>. Published
            listings: <Link to="/mine?status=ACTIVE">{selling.listingCountByStatus.ACTIVE ?? 0}</Link>.
            Awaiting moderation:{' '}
            <Link to="/mine?status=PENDING_REVIEW">
              {selling.listingCountByStatus.PENDING_REVIEW ?? 0}
            </Link>
            . Changes requested:{' '}
            <Link to="/mine?status=REJECTED">{selling.listingCountByStatus.REJECTED ?? 0}</Link>.
          </p>
          {activeOrders(selling.activeOrders, 'Current selling orders')}
        </article>
      </div>
      <nav className="activity-links" aria-label="Quick links">
        <Link to="/sell">
          <Icon name="plus" size={14} />
          Create listing
        </Link>
        <Link to="/messages">
          <Icon name="message" size={14} />
          Unread conversations ({unreadConversations})
        </Link>
        <Link to="/notifications">
          <Icon name="bell" size={14} />
          Unread notifications ({unreadNotifications})
        </Link>
      </nav>
    </section>
  );
}

export function Dashboard() {
  const [user, setUser] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmRemoveAvatar, setConfirmRemoveAvatar] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    let mounted = true;
    restore()
      .then((u) => {
        if (mounted) setUser(u);
      })
      .catch(() => {
        if (mounted) navigate('/login', { replace: true });
      });
    return () => {
      mounted = false;
    };
  }, [navigate]);
  if (!user)
    return (
      <div className="page-state" role="status">
        <div className="page-state__card">
          <Spinner label="" />
          <p>Loading account…</p>
        </div>
      </div>
    );
  const isAdmin = user.role === 'admin';
  return (
    <Shell admin={isAdmin}>
      <section className="profile-hero" aria-labelledby="profile-name">
        <div className="profile-hero__identity">
          <span className="avatar avatar--lg avatar--light" aria-hidden="true">
            {initialsOf(user.name)}
          </span>
          <div>
            <p className="eyebrow">{isAdmin ? 'Administration' : 'Student account'}</p>
            <h1 id="profile-name">{user.name}</h1>
            <p className="profile-hero__meta">
              <span>{user.email}</span>
              <StatusBadge status={user.status} />
            </p>
          </div>
        </div>
        <p className="profile-hero__note">
          {isAdmin
            ? 'Use the administration workspace to review listings and keep the marketplace safe.'
            : 'This single student account lets you buy and sell on campus. Keep your contact preferences up to date.'}
        </p>
      </section>

      {saved && <StatusMessage className="save-notice">{saved}</StatusMessage>}
      {error && (
        <p role="alert" className="form-status form-status--error">
          {error}
        </p>
      )}

      {!isAdmin && <StudentActivity />}

      <div className="account-grid">
        <section className="panel account-form-panel">
          <h2>Profile and contact preferences</h2>
          <p className="lede" style={{ marginTop: '0.35rem' }}>
            Share only what you are comfortable with. Contact details are disclosed to other students only
            when you enable sharing.
          </p>
          <form
            className="account-form"
            onSubmit={async (e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              setBusy(true);
              setError('');
              setSaved('');
              try {
                setUser(
                  await api('/me', {
                    method: 'PATCH',
                    body: {
                      name: fields.get('name'),
                      profile: { department: fields.get('department'), bio: fields.get('bio') },
                      contact: {
                        whatsappEnabled: fields.has('whatsappEnabled'),
                        emailContactEnabled: fields.has('emailContactEnabled'),
                        whatsappNumber: String(fields.get('whatsappNumber') ?? '').trim(),
                      },
                    },
                  }),
                );
                setSaved('Profile updated.');
              } catch (err) {
                setError(err.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="field-row">
              <label>
                Name
                <input name="name" required maxLength="100" defaultValue={user.name} />
              </label>
              <label>
                Department
                <input
                  name="department"
                  maxLength="100"
                  placeholder="e.g. Computer Engineering"
                  defaultValue={user.profile?.department}
                />
              </label>
            </div>
            <label>
              Bio
              <textarea
                name="bio"
                maxLength="500"
                placeholder="A short note about what you study or what you are looking for."
                defaultValue={user.profile?.bio}
              />
            </label>
            <label>
              WhatsApp number including country code
              <input
                type="tel"
                name="whatsappNumber"
                placeholder="e.g. +919876543210"
                defaultValue={user.contact?.whatsappNumber}
              />
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                name="whatsappEnabled"
                defaultChecked={user.contact?.whatsappEnabled}
              />
              <span>Share WhatsApp contact on eligible listings</span>
            </label>
            <label className="check-field">
              <input
                type="checkbox"
                name="emailContactEnabled"
                defaultChecked={user.contact?.emailContactEnabled}
              />
              <span>Share college email on eligible listings</span>
            </label>
            <p className="listing-card__note">
              Turning sharing off prevents future disclosures. It cannot recall details already shared.
            </p>
            <div className="actions-row">
              <button className="button primary" disabled={busy}>
                Save profile
              </button>
            </div>
          </form>
        </section>

        <div className="account-side">
          <details className="account-details">
            <summary>
              <Icon name="camera" size={16} />
              Profile photo
            </summary>
            {user.profile?.avatarUrl && (
              <Photo url={user.profile.avatarUrl} title="Your current profile photo" />
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const body = new FormData(e.currentTarget);
                setBusy(true);
                setError('');
                setSaved('');
                try {
                  setUser(
                    await api('/me/avatar', {
                      method: 'PUT',
                      body,
                      headers: { 'Idempotency-Key': crypto.randomUUID() },
                    }),
                  );
                  setSaved('Profile photo updated.');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                Avatar image
                <input name="image" required type="file" accept="image/png,image/jpeg,image/webp" />
              </label>
              <button className="button button--sm" disabled={busy}>
                Upload avatar
              </button>
            </form>
            {user.profile?.avatarUrl && (
              <button
                type="button"
                className="button button--sm button--danger"
                onClick={() => setConfirmRemoveAvatar(true)}
              >
                Remove avatar
              </button>
            )}
          </details>

          <details className="account-details">
            <summary>
              <Icon name="lock" size={16} />
              Change password
            </summary>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const body = Object.fromEntries(new FormData(e.currentTarget));
                setBusy(true);
                setError('');
                setSaved('');
                try {
                  await api('/me/change-password', { method: 'POST', body });
                  navigate('/login');
                } catch (err) {
                  setError(err.message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <p id="change-password-rules" className="listing-card__note">
                {passwordHint}
              </p>
              {Object.entries({
                currentPassword: 'Current password',
                password: 'New password',
                passwordConfirmation: 'Confirm new password',
              }).map(([key, label]) => (
                <label key={key}>
                  {label}
                  <input
                    name={key}
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete={key === 'currentPassword' ? 'current-password' : 'new-password'}
                    {...(key === 'password' && {
                      ...newPasswordProps,
                      'aria-describedby': 'change-password-rules',
                    })}
                    required
                  />
                </label>
              ))}
              <button
                type="button"
                className="button button--sm"
                aria-pressed={showNewPassword}
                onClick={() => setShowNewPassword((visible) => !visible)}
              >
                {showNewPassword ? 'Hide new passwords' : 'Show new passwords'}
              </button>
              <button className="button primary button--sm" disabled={busy}>
                Change password and sign out
              </button>
            </form>
          </details>
          <ConfirmDialog
            open={confirmRemoveAvatar}
            title="Remove profile photo?"
            description="Your profile photo will be deleted and scheduled for cleanup from private storage."
            confirmLabel="Remove photo"
            tone="danger"
            busy={busy}
            onCancel={() => setConfirmRemoveAvatar(false)}
            onConfirm={async () => {
              setBusy(true);
              setError('');
              setSaved('');
              try {
                setUser(await api('/me/avatar', { method: 'DELETE' }));
                setSaved('Profile photo removed.');
                setConfirmRemoveAvatar(false);
              } catch (err) {
                setError(err.message);
                setConfirmRemoveAvatar(false);
              } finally {
                setBusy(false);
              }
            }}
          />

          <section className="panel signout-panel">
            <div>
              <h3>Sign out</h3>
              <p>End this session on this device.</p>
            </div>
            <button
              type="button"
              className="button button--sm"
              onClick={async () => {
                try {
                  await signOut();
                  navigate('/login');
                } catch {
                  setError('Server logout was not confirmed. Retry sign out.');
                }
              }}
            >
              <Icon name="logout" size={15} />
              Sign out
            </button>
          </section>
        </div>
      </div>
    </Shell>
  );
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((part) => part[0]).join('') || 'CC').toUpperCase();
}
