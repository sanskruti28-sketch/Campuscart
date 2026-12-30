import React from 'react';
import { useAction } from '../lib/hooks.js';
import { StatusMessage } from './ui.jsx';

export function ReportForm({ targetType, targetId }) {
  const a = useAction();
  return (
    <details className="report-details">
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
              <option key={code} value={code}>
                {code.replaceAll('_', ' ')}
              </option>
            ))}
          </select>
        </label>
        <label>
          Details
          <textarea name="description" required maxLength="2000" />
        </label>
        <button type="submit" className="button button--danger button--sm" disabled={a.busy}>
          Submit report
        </button>
        {a.message && <StatusMessage tone={a.error ? 'error' : 'success'}>{a.message}</StatusMessage>}
      </form>
    </details>
  );
}
