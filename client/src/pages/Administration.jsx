import React, { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Breadcrumbs, Shell, useData, Photo } from './Marketplace.jsx';
import { useAction } from '../lib/hooks.js';
import { Icon, Spinner, StatusBadge, StatusMessage } from '../components/ui.jsx';
import { ConfirmDialog, ReasonDialog } from '../components/Dialog.jsx';
import { money, prettyStatus } from '../lib/format.js';

const adminIcons = {
  dashboard: 'chart',
  categories: 'tag',
  users: 'users',
  reports: 'flag',
  'audit-logs': 'receipt',
  orders: 'package',
  'payment-events': 'receipt',
};

export function Administration({ view }) {
  const [query, setQuery] = useSearchParams();
  const state = useData(`/admin/${view}?${query}`, true),
    a = useAction();
  const payload = state.data?.data,
    meta = state.data?.meta,
    rows = Array.isArray(payload) ? payload : null;
  const [selected, setSelected] = useState(null);
  const [confirmState, setConfirmState] = useState(null);
  const [reasonState, setReasonState] = useState(null);
  const goPage = (page) => {
    setSelected(null);
    const next = new URLSearchParams(query);
    if (page > 1) next.set('page', String(page));
    else next.delete('page');
    setQuery(next);
  };
  const titles = {
    dashboard: 'Marketplace analytics',
    categories: 'Categories',
    users: 'Student accounts',
    reports: 'Report queue',
    'audit-logs': 'Audit history',
    orders: 'Order oversight',
    'payment-events': 'Test payment inbox',
  };
  const ledes = {
    dashboard: 'Snapshot and period metrics for the closed-test marketplace.',
    categories: 'Manage the categories students can choose when listing an item.',
    users: 'Search student accounts and review account status actions.',
    reports: 'Review reports submitted by students, including evidence and resolution.',
    'audit-logs': 'Read-only history of administrative and system actions.',
    orders: 'Inspect orders, payment states and resolve orders that need review.',
    'payment-events': 'Inspect Razorpay Test Mode webhook events and request reconciliation.',
  };
  const filterConfig = {
    users: [
      { name: 'q', label: 'Search students' },
      {
        name: 'status',
        label: 'Account status',
        options: ['PENDING_VERIFICATION', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'],
      },
    ],
    reports: [
      {
        name: 'status',
        label: 'Report status',
        options: ['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED'],
      },
      {
        name: 'targetType',
        label: 'Target type',
        options: ['LISTING', 'USER', 'MESSAGE', 'ORDER'],
      },
    ],
    orders: [
      {
        name: 'status',
        label: 'Order status',
        options: ['RESERVED', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'COMPLETED', 'REVIEW_REQUIRED'],
      },
      {
        name: 'paymentMethod',
        label: 'Payment method',
        options: ['OFFLINE', 'ONLINE_TEST'],
      },
      {
        name: 'paymentStatus',
        label: 'Payment status',
        options: [
          'OFFLINE_PENDING',
          'OFFLINE_BUYER_REPORTED',
          'OFFLINE_ACKNOWLEDGED',
          'OFFLINE_DISPUTED',
          'TEST_PENDING',
          'TEST_PROCESSING',
          'TEST_SUCCEEDED',
          'TEST_FAILED',
          'TEST_REVIEW_REQUIRED',
        ],
      },
    ],
    'payment-events': [
      {
        name: 'state',
        label: 'Event state',
        options: ['RECEIVED', 'PROCESSING', 'PROCESSED', 'RETRYABLE', 'REVIEW_REQUIRED', 'IGNORED'],
      },
      {
        name: 'eventType',
        label: 'Provider event type',
        options: [
          'payment.authorized',
          'payment.captured',
          'payment.failed',
          'order.paid',
          'refund.processed',
        ],
      },
    ],
  }[view];
  const clearFilters = () => {
    setSelected(null);
    setQuery({});
  };
  return (
    <Shell admin>
      <div className="page-head">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>{titles[view]}</h1>
          <p className="lede">{ledes[view]}</p>
        </div>
      </div>

      <nav className="app-nav admin-tabs" aria-label="Administration sections">
        {Object.entries(titles).map(([v, name]) => (
          <Link key={v} to={`/admin/${v}`} aria-current={v === view ? 'page' : undefined}>
            <Icon name={adminIcons[v] ?? 'compass'} size={15} />
            {name}
          </Link>
        ))}
      </nav>

      {view === 'dashboard' && (
        <form
          className="filters"
          onSubmit={(e) => {
            e.preventDefault();
            const input = new FormData(e.currentTarget),
              p = new URLSearchParams();
            for (const key of ['from', 'to'])
              if (input.get(key)) p.set(key, new Date(input.get(key)).toISOString());
            setQuery(p);
          }}
        >
          <label>
            From (inclusive)
            <input name="from" type="datetime-local" />
          </label>
          <label>
            To (exclusive)
            <input name="to" type="datetime-local" />
          </label>
          <div className="filter-actions">
            <button className="button primary">Apply dates</button>
          </div>
        </form>
      )}

      {filterConfig && (
        <form
          className="filters"
          key={`${view}:${query}`}
          onSubmit={(e) => {
            e.preventDefault();
            const next = new URLSearchParams();
            for (const [key, value] of new FormData(e.currentTarget)) if (value) next.set(key, value);
            setSelected(null);
            setQuery(next);
          }}
        >
          {filterConfig.map((field) =>
            field.options ? (
              <label key={field.name}>
                {field.label}
                <select name={field.name} defaultValue={query.get(field.name) ?? ''}>
                  <option value="">All</option>
                  {field.options.map((option) => (
                    <option key={option} value={option}>
                      {option.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label key={field.name}>
                {field.label}
                <input name={field.name} defaultValue={query.get(field.name) ?? ''} maxLength="100" />
              </label>
            ),
          )}
          <div className="filter-actions">
            <button type="button" className="button" onClick={clearFilters}>
              Clear filters
            </button>
            <button className="button primary">
              <Icon name="search" size={15} />
              Apply filters
            </button>
          </div>
        </form>
      )}

      {view === 'categories' && (
        <form
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              body = Object.fromEntries(new FormData(form));
            a.run(async () => {
              await a.write('/admin/categories', { ...body, sortOrder: 0, enabled: true });
              form.reset();
              state.reload();
            });
          }}
        >
          <h2>New category</h2>
          <div className="field-row">
            <label>
              Category name
              <input required name="name" />
            </label>
            <label>
              Category slug
              <input required name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="e.g. lab-equipment" />
            </label>
          </div>
          <label>
            Reason
            <input required name="reason" placeholder="Why is this category being added?" />
          </label>
          <div className="actions-row">
            <button className="button primary" disabled={a.busy}>
              Create category
            </button>
          </div>
        </form>
      )}

      {state.loading && (
        <div className="loading-panel" role="status">
          <Spinner label="" />
          Loading…
        </div>
      )}
      {state.error && (
        <div className="error-panel" role="alert">
          <Icon name="alert" size={18} />
          <span>{state.error}</span>
          <button type="button" className="button--sm" onClick={state.reload}>
            Retry
          </button>
        </div>
      )}

      {view === 'dashboard' && payload && (
        <>
          <p className="muted" style={{ marginBottom: '0.75rem' }}>
            {new Date(payload.range.from).toLocaleDateString()} –{' '}
            {new Date(payload.range.to).toLocaleDateString()} ({payload.range.timezone})
          </p>
          <section className="panel" aria-labelledby="snapshot-title">
            <div className="panel__head">
              <h2 id="snapshot-title">Current snapshot</h2>
            </div>
            <dl className="snapshot-grid" aria-label="Current snapshot">
              <div>
                <dt>Active verified students</dt>
                <dd>{payload.snapshot.activeVerifiedStudents}</dd>
              </div>
              {Object.entries({
                'Listings by status': payload.snapshot.listingsByStatus,
                'Orders by status': payload.snapshot.ordersByStatus,
                'Reports by status': payload.snapshot.reportsByStatus,
              }).map(([label, values]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {Object.entries(values ?? {})
                      .map(([status, count]) => `${status}: ${count}`)
                      .join(' · ')}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="panel" aria-labelledby="period-title" style={{ marginTop: '1rem' }}>
            <div className="panel__head">
              <h2 id="period-title">Selected period</h2>
            </div>
            <div className="metric-grid" style={{ marginTop: 0 }}>
              {Object.entries({
                'Listings created': payload.period.newListings,
                'New verified students': payload.period.newVerifiedStudents,
                'Orders placed': payload.period.newOrders,
                'Completed handoffs': payload.period.completedOrders,
                'Expired reservations': payload.period.expiredReservations,
                'New reports': payload.period.newReports,
                'Simulated test payment volume (INR)': (
                  payload.period.testPayments.acceptedAmountMinor / 100
                ).toFixed(2),
                'Test payment review events': payload.period.testPayments.reviewCount,
                'Failed test attempts': payload.period.testPayments.failedAttemptCount,
                'Offline payments acknowledged by both parties': payload.period.offlineAcknowledgedCount,
              }).map(([label, value]) => (
                <article className="metric-card" key={label}>
                  <h2>{value}</h2>
                  <p>{label}</p>
                </article>
              ))}
            </div>
          </section>
          {payload.daily?.length > 0 && (
            <section className="panel" aria-labelledby="daily-title" style={{ marginTop: '1rem' }}>
              <div className="panel__head">
                <h2 id="daily-title">Daily activity</h2>
                <span className="muted">{payload.range.timezone}</span>
              </div>
              <div className="table-wrap">
                <table className="daily-table">
                  <caption className="sr-only">Daily marketplace activity counts for the selected period</caption>
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col">Listings</th>
                      <th scope="col">Orders</th>
                      <th scope="col">Completed</th>
                      <th scope="col">Reports</th>
                      <th scope="col">Test accepted (INR)</th>
                      <th scope="col">Offline ack.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {payload.daily.slice(-31).map((day) => (
                      <tr key={day.date}>
                        <th scope="row">{day.date}</th>
                        <td>{day.newListings}</td>
                        <td>{day.newOrders}</td>
                        <td>{day.completedOrders}</td>
                        <td>{day.newReports}</td>
                        <td>{(day.testAcceptedAmountMinor / 100).toFixed(2)}</td>
                        <td>{day.offlineAcknowledgedCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {rows && !rows.length && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Icon name="package" size={20} />
          </span>
          <strong>Nothing to show</strong>
          <p>
            {filterConfig && query.toString()
              ? 'No records match the current filters.'
              : 'No records found.'}
          </p>
          {filterConfig && query.toString() && (
            <button type="button" className="button" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="record-list">
          {rows.map((row) => (
            <article className="record-card" key={row.id}>
              <div className="record-card__head">
                <h2>{row.name ?? row.action ?? row.title ?? row.eventType ?? row.reasonCode}</h2>
                {row.createdAt && (
                  <span className="record-card__time">
                    Recorded {new Date(row.createdAt).toLocaleString()}
                  </span>
                )}
              </div>
              <p className="record-card__meta">
                {[
                  row.email,
                  row.targetType && `Target: ${row.targetType}${row.targetId ? ` ${row.targetId}` : ''}`,
                  row.reporter?.name && `Reporter: ${row.reporter.name}`,
                  view === 'payment-events' && row.state && prettyStatus(row.state),
                  row.paymentStatus && prettyStatus(row.paymentStatus),
                  row.reasonCode && prettyStatus(row.reasonCode),
                  row.description,
                  row.reason,
                  row.resolutionCode && prettyStatus(row.resolutionCode),
                  row.resolutionNotes,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              {view === 'orders' && (
                <div className="actions-row">
                  <StatusBadge status={row.status} />
                  {row.paymentStatus && <StatusBadge status={row.paymentStatus} />}
                  <Link className="button button--sm" to={`/admin/orders/${row.id}`}>
                    Open order review
                    <Icon name="arrowRight" size={14} />
                  </Link>
                </div>
              )}
              {view === 'reports' && row.evidenceImages?.length > 0 && (
                <div className="evidence" aria-label="Report evidence">
                  {row.evidenceImages.map((image) => (
                    <Photo key={image.publicId} url={image.secureUrl} title="Report evidence image" />
                  ))}
                </div>
              )}
              {view === 'reports' && row.resolvedAt && (
                <p className="listing-card__note">
                  Decision recorded {new Date(row.resolvedAt).toLocaleString()}.
                </p>
              )}
              {view === 'users' && (
                <div className="actions-row">
                  <StatusBadge status={row.status} />
                  <button type="button" className="button button--sm" onClick={() => setSelected(row)}>
                    {row.status === 'SUSPENDED' ? 'Restore' : 'Suspend'} account
                  </button>
                </div>
              )}
              {view === 'categories' && (
                <div className="actions-row">
                  <StatusBadge status={row.enabled ? 'ACTIVE' : 'REMOVED'} label={row.enabled ? 'Enabled' : 'Disabled'} />
                  <button
                    type="button"
                    className="button button--sm"
                    disabled={a.busy}
                    onClick={() =>
                      setReasonState({
                        title: `${row.enabled ? 'Disable' : 'Enable'} ${row.name}?`,
                        description: row.enabled
                          ? 'Students will no longer be able to assign new listings to this category.'
                          : 'This category will become available for listings again.',
                        label: 'Reason',
                        confirmLabel: row.enabled ? 'Disable category' : 'Enable category',
                        tone: row.enabled ? 'danger' : 'primary',
                        onSubmit: (reason) =>
                          a.run(async () => {
                            await a.write(
                              `/admin/categories/${row.id}`,
                              {
                                name: row.name,
                                enabled: !row.enabled,
                                sortOrder: row.sortOrder,
                                expectedVersion: row.version,
                                reason,
                              },
                              'PATCH',
                            );
                            state.reload();
                          }),
                      })
                    }
                  >
                    {row.enabled ? 'Disable' : 'Enable'} category
                  </button>
                </div>
              )}
              {view === 'orders' && row.status === 'REVIEW_REQUIRED' && (
                <form
                  className="inline-form stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const body = Object.fromEntries(new FormData(e.currentTarget));
                    setConfirmState({
                      title: 'Apply order review decision?',
                      description: `This will apply ${prettyStatus(body.decision)} to order ${row.id} and record an audit event.`,
                      confirmLabel: 'Apply decision',
                      tone: body.decision === 'CANCEL_ORDER' ? 'danger' : 'primary',
                      onConfirm: () =>
                        a.run(async () => {
                          await a.write(`/admin/orders/${row.id}/resolve-review`, {
                            ...body,
                            expectedVersion: row.version,
                          });
                          state.reload();
                        }),
                    });
                  }}
                >
                  <label>
                    Decision
                    <select name="decision">
                      {['RETURN_TO_CONFIRMED', 'COMPLETE_ORDER', 'CANCEL_ORDER'].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Reason
                    <textarea required name="reason" />
                  </label>
                  <div className="actions-row">
                    <button className="button button--sm" disabled={a.busy}>
                      Resolve order review
                    </button>
                  </div>
                </form>
              )}
              {(view === 'payment-events' ||
                (view === 'orders' && row.paymentStatus?.startsWith('TEST_'))) && (
                <div className="actions-row">
                  <button
                    type="button"
                    className="button button--sm"
                    disabled={a.busy}
                    onClick={() =>
                      setReasonState({
                        title: 'Request trusted reconciliation',
                        description: 'Queue a backend verification fetch against Razorpay TEST mode.',
                        label: 'Reason',
                        confirmLabel: 'Queue reconciliation',
                        onSubmit: (reason) =>
                          a.run(async () => {
                            await a.write(`/admin/${view}/${row.id}/reconcile`, { reason });
                            a.setMessage('Reconciliation queued.');
                          }),
                      })
                    }
                  >
                    Request trusted reconciliation
                  </button>
                </div>
              )}
              {view === 'reports' && ['OPEN', 'IN_REVIEW'].includes(row.status) && (
                <div className="actions-row">
                  <StatusBadge status={row.status} />
                  <button
                    type="button"
                    className="button button--sm"
                    onClick={() => setSelected(row)}
                  >
                    Review report
                  </button>
                </div>
              )}
              {selected?.id === row.id && (
                <form
                  className="inline-form stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const formData = new FormData(e.currentTarget),
                      reason = formData.get('reason'),
                      action = e.nativeEvent.submitter.value;
                    const body =
                      view === 'users'
                        ? { reason, ...(action === 'suspend' && { reasonCode: 'POLICY_REVIEW' }) }
                        : action === 'claim'
                          ? { expectedVersion: row.version, takeoverReason: reason }
                          : action === 'resolve'
                            ? {
                                expectedVersion: row.version,
                                resolutionNotes: reason,
                                resolutionCode: formData.get('resolutionCode') ?? 'GUIDANCE',
                              }
                            : { expectedVersion: row.version, reason };
                    setConfirmState({
                      title: `Confirm ${action.replaceAll('-', ' ')}?`,
                      description: 'This decision will be recorded in the audit log.',
                      confirmLabel: `Confirm ${action.replaceAll('-', ' ')}`,
                      tone: ['suspend', 'remove-message'].includes(action) ? 'danger' : 'primary',
                      onConfirm: () =>
                        a.run(async () => {
                          await a.write(`/admin/${view}/${row.id}/${action}`, body);
                          setSelected(null);
                          state.reload();
                        }),
                    });
                  }}
                >
                  <label>
                    Reason or resolution notes
                    <textarea name="reason" required maxLength="2000" />
                  </label>
                  {view === 'reports' && row.status === 'IN_REVIEW' && (
                    <label>
                      Resolution code
                      <select name="resolutionCode" defaultValue="GUIDANCE">
                        {['NO_VIOLATION', 'GUIDANCE', 'OTHER'].map((code) => (
                          <option key={code}>{code}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <div className="button-row">
                    {(view === 'users'
                      ? [row.status === 'SUSPENDED' ? 'restore' : 'suspend']
                      : row.status === 'OPEN'
                        ? ['claim']
                        : [
                            'claim',
                            'resolve',
                            'dismiss',
                            ...(row.targetType === 'MESSAGE' ? ['remove-message'] : []),
                          ]
                    ).map((action) => (
                      <button
                        key={action}
                        value={action}
                        disabled={a.busy}
                        className={`button button--sm ${
                          ['suspend', 'remove-message'].includes(action)
                            ? 'button--danger'
                            : action === 'resolve'
                              ? 'button--success'
                              : ''
                        }`.trim()}
                      >
                        {action}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="button button--sm button--subtle"
                      onClick={() => setSelected(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </form>
              )}
            </article>
          ))}
        </div>
      )}

      {meta && (meta.hasMore || meta.page > 1) && (
        <nav className="pagination" aria-label="Admin records pagination">
          <span>
            Page {meta.page} of {Math.max(meta.totalPages ?? 1, 1)} · {meta.total ?? rows?.length} records
          </span>
          <div className="button-row">
            {meta.page > 1 && (
              <button type="button" className="button button--sm" disabled={state.loading} onClick={() => goPage(1)}>
                First page
              </button>
            )}
            {meta.page > 1 && (
              <button
                type="button"
                className="button button--sm"
                disabled={state.loading}
                onClick={() => goPage(meta.page - 1)}
              >
                Previous page
              </button>
            )}
            {meta.hasMore && (
              <button
                type="button"
                className="button button--sm"
                disabled={state.loading}
                onClick={() => goPage(meta.page + 1)}
              >
                Next page
              </button>
            )}
          </div>
        </nav>
      )}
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
      <ReasonDialog
        open={!!reasonState}
        title={reasonState?.title}
        description={reasonState?.description}
        label={reasonState?.label}
        confirmLabel={reasonState?.confirmLabel}
        tone={reasonState?.tone}
        busy={a.busy}
        onCancel={() => setReasonState(null)}
        onConfirm={async (reason) => {
          const fn = reasonState?.onSubmit;
          setReasonState(null);
          await fn?.(reason);
        }}
      />
    </Shell>
  );
}

export function AdminOrderDetail() {
  const { id } = useParams();
  const state = useData(`/admin/orders/${id}`);
  const events = useData(`/admin/orders/${id}/events?limit=50`, true);
  const a = useAction();
  const [confirmState, setConfirmState] = useState(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  return (
    <Shell admin>
      <Breadcrumbs
        items={[
          { to: '/admin/dashboard', label: 'Administration' },
          { to: '/admin/orders', label: 'Orders' },
          { label: `Order ${id.slice(-6)}` },
        ]}
      />
      <div className="page-head">
        <div>
          <h1>Order oversight</h1>
          <p className="lede">Read-only order state, payment summary, event timeline and review actions.</p>
        </div>
      </div>
      {state.loading && (
        <div className="loading-panel" role="status">
          <Spinner label="" />
          Loading order…
        </div>
      )}
      {state.error && (
        <div className="error-panel" role="alert">
          <Icon name="alert" size={18} />
          <span>{state.error}</span>
          <button type="button" className="button--sm" onClick={state.reload}>
            Retry
          </button>
        </div>
      )}
      {state.data && (
        <div className="order-layout">
          <div className="order-main">
            <section className="panel order-hero">
              <div className="detail-meta">
                <StatusBadge status={state.data.status} />
                <StatusBadge status={state.data.paymentStatus} />
              </div>
              <h2>{state.data.itemSnapshot?.title}</h2>
              <p className="order-meta">
                <span className="tabular">{money(state.data.amountMinor)}</span>
                <span>·</span>
                <span>{state.data.paymentMethod === 'ONLINE_TEST' ? 'Razorpay Test Mode' : 'Offline'}</span>
                <span>·</span>
                <span>Holds claim: {state.data.holdsClaim ? 'Yes' : 'No'}</span>
              </p>
              <dl className="order-facts">
                <div>
                  <dt>Buyer</dt>
                  <dd>{state.data.buyer?.name ?? '—'}</dd>
                </div>
                <div>
                  <dt>Seller</dt>
                  <dd>{state.data.seller?.name ?? '—'}</dd>
                </div>
                <div>
                  <dt>Review reason</dt>
                  <dd>{state.data.reviewReason ? prettyStatus(state.data.reviewReason) : 'None'}</dd>
                </div>
                <div>
                  <dt>Reservation deadline</dt>
                  <dd>{state.data.reservation?.expiresAt ? new Date(state.data.reservation.expiresAt).toLocaleString() : '—'}</dd>
                </div>
              </dl>
            </section>
            <section className="panel">
              <div className="panel__head">
                <h2>Event timeline</h2>
              </div>
              {events.loading && <p className="muted">Loading events…</p>}
              {events.error && <p className="form-error">{events.error}</p>}
              {events.data?.data?.length > 0 ? (
                <ol className="order-timeline">
                  {events.data.data.map((ev) => (
                    <li key={ev.id}>
                      <strong>{prettyStatus(ev.eventType)}</strong> ·{' '}
                      {new Date(ev.createdAt).toLocaleString()}
                      {ev.fromStatus || ev.toStatus ? ` (${prettyStatus(ev.fromStatus ?? 'none')} → ${prettyStatus(ev.toStatus ?? 'none')})` : ''}
                    </li>
                  ))}
                </ol>
              ) : (
                !events.loading && <p className="muted">No events recorded.</p>
              )}
            </section>
          </div>
          <aside className="order-side">
            {state.data.status === 'REVIEW_REQUIRED' && (
              <section className="panel">
                <h2>Resolve review</h2>
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const body = Object.fromEntries(new FormData(e.currentTarget));
                    setConfirmState({
                      title: 'Apply order review decision?',
                      description: `Apply ${prettyStatus(body.decision)} to this order?`,
                      confirmLabel: 'Apply decision',
                      tone: body.decision === 'CANCEL_ORDER' ? 'danger' : 'primary',
                      onConfirm: () =>
                        a.run(async () => {
                          await a.write(`/admin/orders/${id}/resolve-review`, {
                            ...body,
                            expectedVersion: state.data.version,
                          });
                          state.reload();
                          events.reload();
                        }),
                    });
                  }}
                >
                  <label>
                    Decision
                    <select name="decision">
                      {['RETURN_TO_CONFIRMED', 'COMPLETE_ORDER', 'CANCEL_ORDER'].map((k) => (
                        <option key={k} value={k}>
                          {prettyStatus(k)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Reason
                    <textarea required name="reason" maxLength="2000" />
                  </label>
                  <button className="button primary" disabled={a.busy}>
                    Resolve order review
                  </button>
                </form>
              </section>
            )}
            {state.data.paymentMethod === 'ONLINE_TEST' && (
              <section className="panel panel--soft stack">
                <h2>Provider reconciliation</h2>
                <button type="button" className="button" disabled={a.busy} onClick={() => setReasonOpen(true)}>
                  Request trusted reconciliation
                </button>
              </section>
            )}
            {a.message && <StatusMessage tone={a.error ? 'error' : 'neutral'}>{a.message}</StatusMessage>}
          </aside>
        </div>
      )}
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
      <ReasonDialog
        open={reasonOpen}
        title="Request trusted reconciliation"
        description="Queue a backend verification fetch against Razorpay TEST mode."
        confirmLabel="Queue reconciliation"
        busy={a.busy}
        onCancel={() => setReasonOpen(false)}
        onConfirm={async (reason) => {
          setReasonOpen(false);
          await a.run(async () => {
            await a.write(`/admin/orders/${id}/reconcile`, { reason });
            a.setMessage('Reconciliation queued.');
          });
        }}
      />
    </Shell>
  );
}

export function MyReports() {
  const { id } = useParams();
  const result = useData(id ? `/me/reports/${id}` : '/me/reports');
  const reports = id ? [result.data] : result.data;
  return (
    <Shell>
      <div className="page-head">
        <div>
          <p className="eyebrow">Safety</p>
          <h1>{id ? 'Report details' : 'My reports'}</h1>
          <p className="lede">
            {id
              ? 'What you submitted and the latest status from the moderation team.'
              : 'Reports you have submitted for review by campus moderators.'}
          </p>
        </div>
        {id && (
          <div className="page-head__actions">
            <Link className="button" to="/reports">
              All my reports
            </Link>
          </div>
        )}
      </div>
      {result.loading && (
        <div className="loading-panel" role="status">
          <Spinner label="" />
          Loading reports…
        </div>
      )}
      {result.error && (
        <div className="error-panel" role="alert">
          <Icon name="alert" size={18} />
          <span>{result.error}</span>
          <button type="button" className="button--sm" onClick={result.reload}>
            Retry
          </button>
        </div>
      )}
      {result.data && !reports.length && (
        <div className="empty-state">
          <span className="empty-state__icon">
            <Icon name="flag" size={20} />
          </span>
          <strong>No reports submitted</strong>
          <p>No reports submitted.</p>
        </div>
      )}
      {result.data && reports.length > 0 && (
        <div className="record-list">
          {reports.map((report) => (
            <article className="report-card" key={report.id}>
              <div className="record-card__head">
                <h2>{report.targetType.toLowerCase()} report</h2>
                <StatusBadge status={report.status} />
              </div>
              <p className="record-card__meta">
                Submitted {new Date(report.createdAt).toLocaleString()} ·{' '}
                {report.reasonCode.replaceAll('_', ' ')}
              </p>
              <p className="report-status">Status: {report.status.replaceAll('_', ' ')}</p>
              {report.resolvedAt && (
                <p className="listing-card__note">
                  Decision recorded {new Date(report.resolvedAt).toLocaleString()}.
                </p>
              )}
              {!id && (
                <div className="actions-row">
                  <Link className="button button--sm" to={`/reports/${report.id}`}>
                    View report details
                  </Link>
                </div>
              )}
            </article>
          ))}
        </div>
      )}
    </Shell>
  );
}
