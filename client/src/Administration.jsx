import React, { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Shell, useData, useAction } from './Marketplace.jsx';
export function Administration({ view }) {
  const [query, setQuery] = useSearchParams();
  const data = useData(`/admin/${view}?${query}`),
    a = useAction();
  const [selected, setSelected] = useState(null);
  const titles = {
    dashboard: 'Marketplace analytics',
    categories: 'Categories',
    users: 'Student accounts',
    reports: 'Report queue',
    'audit-logs': 'Audit history',
    orders: 'Order oversight',
    'payment-events': 'Test payment inbox',
  };
  return (
    <Shell admin>
      <h1>{titles[view]}</h1>
      <nav>
        {Object.entries(titles)
          .filter(([v]) => v !== view)
          .map(([v, name]) => (
            <Link key={v} to={`/admin/${v}`}>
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
          <button>Apply dates</button>
        </form>
      )}
      {view === 'users' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setQuery({ q: new FormData(e.currentTarget).get('q') });
          }}
        >
          <label>
            Search students
            <input name="q" />
          </label>
          <button>Search</button>
        </form>
      )}
      {view === 'categories' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget,
              body = Object.fromEntries(new FormData(form));
            a.run(async () => {
              await a.write('/admin/categories', { ...body, sortOrder: 0, enabled: true });
              form.reset();
              data.reload();
            });
          }}
        >
          <label>
            Category name
            <input required name="name" />
          </label>
          <label>
            Category slug
            <input required name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" />
          </label>
          <label>
            Reason
            <input required name="reason" />
          </label>
          <button disabled={a.busy}>Create category</button>
        </form>
      )}
      {data.loading && <p>Loading…</p>}
      {data.error && (
        <p role="alert">
          {data.error} <button onClick={data.reload}>Retry</button>
        </p>
      )}
      {view === 'dashboard' && data.data && (
        <>
          <p>
            {new Date(data.data.range.from).toLocaleDateString()} –{' '}
            {new Date(data.data.range.to).toLocaleDateString()}
          </p>
          <section>
            {Object.entries({
              'Currently active verified students': data.data.snapshot.activeVerifiedStudents,
              'Listings created': data.data.period.newListings,
              'Orders placed': data.data.period.newOrders,
              'Completed handoffs': data.data.period.completedOrders,
              'New reports': data.data.period.newReports,
              'Simulated test payment volume (INR)': (
                data.data.period.testPayments.acceptedAmountMinor / 100
              ).toFixed(2),
              'Offline payments acknowledged by both parties': data.data.period.offlineAcknowledgedCount,
            }).map(([label, value]) => (
              <article key={label}>
                <h2>{value}</h2>
                <p>{label}</p>
              </article>
            ))}
          </section>
        </>
      )}
      {Array.isArray(data.data) && !data.data.length && <p>No records found.</p>}
      {Array.isArray(data.data) &&
        data.data.map((row) => (
          <article key={row.id}>
            <h2>{row.name ?? row.action ?? row.title ?? row.eventType ?? row.reasonCode}</h2>
            <p>
              {[
                row.email,
                row.targetType,
                row.status,
                row.state,
                row.paymentStatus,
                row.description,
                row.reason,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
            {view === 'users' && (
              <button onClick={() => setSelected(row)}>
                {row.status === 'SUSPENDED' ? 'Restore' : 'Suspend'} account
              </button>
            )}
            {view === 'categories' && (
              <button
                disabled={a.busy}
                onClick={() => {
                  const reason = window.prompt(
                    `Reason to ${row.enabled ? 'disable' : 'enable'} ${row.name}?`,
                  );
                  if (reason)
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
                      data.reload();
                    });
                }}
              >
                {row.enabled ? 'Disable' : 'Enable'} category
              </button>
            )}
            {view === 'orders' && row.status === 'REVIEW_REQUIRED' && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const body = Object.fromEntries(new FormData(e.currentTarget));
                  if (window.confirm('Apply this reviewed decision?'))
                    a.run(async () => {
                      await a.write(`/admin/orders/${row.id}/resolve-review`, {
                        ...body,
                        expectedVersion: row.version,
                      });
                      data.reload();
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
                <button disabled={a.busy}>Resolve order review</button>
              </form>
            )}
            {(view === 'payment-events' || (view === 'orders' && row.paymentStatus?.startsWith('TEST_'))) && (
              <button
                disabled={a.busy}
                onClick={() => {
                  const reason = window.prompt('Reason to request provider reconciliation?');
                  if (reason)
                    a.run(async () => {
                      await a.write(`/admin/${view}/${row.id}/reconcile`, { reason });
                      a.setMessage('Reconciliation queued.');
                    });
                }}
              >
                Request trusted reconciliation
              </button>
            )}
            {view === 'reports' && ['OPEN', 'IN_REVIEW'].includes(row.status) && (
              <button onClick={() => setSelected(row)}>Review report</button>
            )}
            {selected?.id === row.id && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const reason = new FormData(e.currentTarget).get('reason'),
                    action = e.nativeEvent.submitter.value;
                  if (!window.confirm(`Confirm ${action}?`)) return;
                  const body =
                    view === 'users'
                      ? { reason, ...(action === 'suspend' && { reasonCode: 'POLICY_REVIEW' }) }
                      : action === 'claim'
                        ? { expectedVersion: row.version, takeoverReason: reason }
                        : action === 'resolve'
                          ? {
                              expectedVersion: row.version,
                              resolutionNotes: reason,
                              resolutionCode: 'GUIDANCE',
                            }
                          : { expectedVersion: row.version, reason };
                  a.run(async () => {
                    await a.write(`/admin/${view}/${row.id}/${action}`, body);
                    setSelected(null);
                    data.reload();
                  });
                }}
              >
                <label>
                  Reason or resolution notes
                  <textarea name="reason" required maxLength="2000" />
                </label>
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
                  <button key={action} value={action} disabled={a.busy}>
                    {action}
                  </button>
                ))}
                <button type="button" onClick={() => setSelected(null)}>
                  Cancel
                </button>
              </form>
            )}
          </article>
        ))}
      <p role="status">{a.message}</p>
    </Shell>
  );
}
export function MyReports() {
  const { id } = useParams();
  const result = useData(id ? `/me/reports/${id}` : '/me/reports');
  const reports = id ? [result.data] : result.data;
  return (
    <Shell>
      <h1>{id ? 'Report details' : 'My reports'}</h1>
      {result.loading && <p role="status">Loading reports…</p>}
      {result.error && (
        <p role="alert">
          {result.error} <button onClick={result.reload}>Retry</button>
        </p>
      )}
      {result.data && !reports.length && <p>No reports submitted.</p>}
      {result.data &&
        reports.map((report) => (
          <article key={report.id}>
            <h2>{report.targetType.toLowerCase()} report</h2>
            <p>
              Submitted {new Date(report.createdAt).toLocaleString()} ·{' '}
              {report.reasonCode.replaceAll('_', ' ')}
            </p>
            <p>Status: {report.status.replaceAll('_', ' ')}</p>
            {report.resolvedAt && <p>Decision recorded {new Date(report.resolvedAt).toLocaleString()}.</p>}
            {id ? (
              <Link to="/reports">All my reports</Link>
            ) : (
              <Link to={`/reports/${report.id}`}>View report details</Link>
            )}
          </article>
        ))}
    </Shell>
  );
}
export function ReportForm({ targetType, targetId }) {
  const a = useAction();
  return (
    <details>
      <summary>Report this {targetType.toLowerCase()}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const body = Object.fromEntries(new FormData(e.currentTarget));
          a.run(async () => {
            await a.write('/reports', { targetType, targetId, ...body });
            a.setMessage('Report submitted for review.');
          });
        }}
      >
        <label>
          Reason
          <select name="reasonCode">
            {{
              LISTING: ['MISLEADING_LISTING', 'PROHIBITED_ITEM', 'SPAM', 'OTHER'],
              USER: ['HARASSMENT', 'SPAM', 'OTHER'],
              MESSAGE: ['HARASSMENT', 'SPAM', 'OTHER'],
              ORDER: ['ORDER_DISPUTE', 'FRAUD_SUSPECTED', 'OTHER'],
            }[targetType].map((code) => (
              <option key={code}>{code}</option>
            ))}
          </select>
        </label>
        <label>
          Details
          <textarea name="description" required maxLength="2000" />
        </label>
        <button disabled={a.busy}>Submit report</button>
        <p role="status">{a.message}</p>
      </form>
    </details>
  );
}
