import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, restore, signIn, signOut } from './api.js';
import { Photo, useData } from './Marketplace.jsx';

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
const passwordHint = 'Use at least 8 characters, including an uppercase letter, a number, and a special character (such as ! or #). Maximum: 72 UTF-8 bytes.';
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
  const options = useData(page === 'register' ? '/auth/registration-options' : null);
  const createsPassword = ['register', 'reset-password'].includes(page);
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token'));
  useEffect(() => {
    if (location.hash) history.replaceState(history.state, '', location.pathname);
  }, []);
  if (!spec)
    return (
      <main>
        <h1>Page not found</h1>
        <Link to="/">Home</Link>
      </main>
    );
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (createsPassword && fields.password !== fields.passwordConfirmation) {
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
        setMessage(
          {
            register: 'Registration request accepted. Check your college inbox for verification instructions. If you already verified your account, log in.',
            'verify-email': 'Email verified. You can now log in.',
            'reset-password': 'Password changed. Log in again.',
          }[page] ?? 'Request accepted. Check your college mailbox for an eligible account.',
        );
      }
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="account">
      <Link to="/">Campus Cart</Link>
      <h1>{spec[0]}</h1>
      <form onSubmit={submit}>
        {spec.slice(1).map((key) => (
          <React.Fragment key={key}><label>
            {labels[key]}
            <input
              name={key}
              required
              type={
                key === 'acceptTerms'
                  ? 'checkbox'
                  : key === 'email'
                    ? 'email'
                     : key.startsWith('password')
                      ? 'password'
                      : 'text'
              }
              maxLength={key === 'name' ? 100 : 254}
              {...(createsPassword && key === 'password' && newPasswordProps)}
              {...(page === 'register' && key === 'email' && options.data && {'aria-describedby':'college-email-domains'})}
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
            {page === 'register' && key === 'email' && options.data && (
              <small id="college-email-domains">Accepted email domains: {options.data.emailDomains.map(d => `@${d}`).join(', ')}</small>
            )}
            {createsPassword && key === 'password' && <small id="password-rules">{passwordHint}</small>}
          </React.Fragment>
        ))}
        {page === 'register' && (
          <details>
            <summary>Closed-test terms and privacy notice</summary>Use only synthetic account details. Your
            account is stored in the local development database. Online payments are simulated.
          </details>
        )}
        <button className="primary" disabled={busy}>
          {busy ? 'Submitting…' : spec[0]}
        </button>
      </form>
      <p role="status">{message}</p>
      <nav>
        {['login', 'register', 'forgot-password', 'resend-verification']
          .filter((k) => k !== page)
          .map((k) => (
            <Link key={k} to={`/${k}`}>
              {pages[k][0]}
            </Link>
          ))}
      </nav>
    </main>
  );
}
function StudentActivity() {
  const activity = useData('/me/dashboard');
  if (activity.loading) return <p role="status">Loading marketplace activity…</p>;
  if (activity.error)
    return (
      <p role="alert">
        {activity.error} <button onClick={activity.reload}>Retry activity</button>
      </p>
    );
  const { buying, selling, unreadConversations, unreadNotifications } = activity.data;
  const orderCounts = (counts) => (
    <dl>
      {Object.entries({
        RESERVED: 'Reserved',
        CONFIRMED: 'Awaiting handoff',
        REVIEW_REQUIRED: 'Needs review',
        COMPLETED: 'Completed',
        CANCELLED: 'Cancelled',
        EXPIRED: 'Expired',
      }).map(([status, label]) => (
        <div key={status}>
          <dt>{label}</dt>
          <dd>{counts[status] ?? 0}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <section aria-label="Marketplace activity">
      <h2>Purchases</h2>
      {orderCounts(buying.countByStatus)}
      <Link to="/wishlist">Wishlist ({buying.wishlistCount})</Link>
      <h2>Sales</h2>
      {orderCounts(selling.orderCountByStatus)}
      <p>
        Draft listings: {selling.listingCountByStatus.DRAFT ?? 0}. Awaiting moderation:{' '}
        {selling.listingCountByStatus.PENDING_REVIEW ?? 0}. Changes requested:{' '}
        {selling.listingCountByStatus.REJECTED ?? 0}.
      </p>
      <nav>
        <Link to="/sell">Create listing</Link>
        <Link to="/messages">Unread conversations ({unreadConversations})</Link>
        <Link to="/notifications">Unread notifications ({unreadNotifications})</Link>
      </nav>
    </section>
  );
}
export function Dashboard() {
  const [user, setUser] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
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
  if (!user) return <main role="status">Loading account…</main>;
  return (
    <main className="account">
      <p className="eyebrow">{user.role === 'admin' ? 'Administration' : 'Student account'}</p>
      <h1>{user.name}</h1>
      <p>
        {user.email} · {user.status}
      </p>
      <nav>
        {user.role === 'admin' ? (
          <>
            <Link to="/admin/dashboard">Admin dashboard</Link>
            <Link to="/admin/listings">Review listings</Link>
          </>
        ) : (
          <>
            <Link to="/market">Marketplace</Link>
            <Link to="/mine">My listings</Link>
            <Link to="/orders/buying">Buying</Link>
            <Link to="/orders/selling">Selling</Link>
          </>
        )}
      </nav>
      {user.role === 'student' && <StudentActivity />}
      <h2>Profile and contact preferences</h2>
      <form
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
                    ...(fields.get('whatsappNumber') && { whatsappNumber: fields.get('whatsappNumber') }),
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
        <label>
          Name
          <input name="name" required maxLength="100" defaultValue={user.name} />
        </label>
        <label>
          Department
          <input name="department" maxLength="100" defaultValue={user.profile?.department} />
        </label>
        <label>
          Bio
          <textarea name="bio" maxLength="500" defaultValue={user.profile?.bio} />
        </label>
        <label>
          WhatsApp number including country code
          <input type="tel" name="whatsappNumber" defaultValue={user.contact?.whatsappNumber} />
        </label>
        <label>
          Share WhatsApp contact on eligible listings
          <input type="checkbox" name="whatsappEnabled" defaultChecked={user.contact?.whatsappEnabled} />
        </label>
        <label>
          Share college email on eligible listings
          <input
            type="checkbox"
            name="emailContactEnabled"
            defaultChecked={user.contact?.emailContactEnabled}
          />
        </label>
        <p>Turning sharing off prevents future disclosures. It cannot recall details already shared.</p>
        <button disabled={busy}>Save profile</button>
      </form>
      <p role="status">{saved}</p>
      <details>
        <summary>Profile photo</summary>
        {user.profile?.avatarUrl && <Photo url={user.profile.avatarUrl} title="Your current profile photo" />}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const body = new FormData(e.currentTarget);
            setBusy(true);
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
          <button disabled={busy}>Upload avatar</button>
        </form>
        {user.profile?.avatarUrl && (
          <button
            onClick={async () => {
              if (window.confirm('Remove your profile photo?'))
                try {
                  setUser(await api('/me/avatar', { method: 'DELETE' }));
                } catch (err) {
                  setError(err.message);
                }
            }}
          >
            Remove avatar
          </button>
        )}
      </details>
      <details>
        <summary>Change password</summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const body = Object.fromEntries(new FormData(e.currentTarget));
            setBusy(true);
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
          {Object.entries({
            currentPassword: 'Current password',
            password: 'New password',
            passwordConfirmation: 'Confirm new password',
          }).map(([key, label]) => (
            <label key={key}>
              {label}
              <input
                name={key}
                type="password"
                autoComplete={key === 'currentPassword' ? 'current-password' : 'new-password'}
                {...(key === 'password' && newPasswordProps)}
                required
              />
            </label>
          ))}
          <p id="password-rules">{passwordHint}</p>
          <button disabled={busy}>Change password and sign out</button>
        </form>
      </details>
      <button
        onClick={async () => {
          try {
            await signOut();
            navigate('/login');
          } catch {
            setError('Server logout was not confirmed. Retry sign out.');
          }
        }}
      >
        Sign out
      </button>
      <p role="status">{error}</p>
    </main>
  );
}
