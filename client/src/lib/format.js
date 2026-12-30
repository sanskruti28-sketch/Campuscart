const numberFormat = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

export const money = (minor) =>
  Number.isFinite(minor)
    ? numberFormat.format(minor / 100).replace(/\.00$/, '')
    : 'Price not set';

export const prettyCondition = (value) =>
  ({
    LIKE_NEW: 'Like new',
    GOOD: 'Good',
    FAIR: 'Fair',
    POOR: 'Poor',
  })[value] ?? value ?? '';

export const statusLabels = {
  ACTIVE: 'Active',
  DRAFT: 'Draft',
  PENDING_REVIEW: 'Pending review',
  REJECTED: 'Changes requested',
  REMOVED: 'Removed',
  RESERVED: 'Reserved',
  SOLD: 'Sold',
  WITHDRAWN: 'Withdrawn',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
  REVIEW_REQUIRED: 'Needs review',
  OPEN: 'Open',
  IN_REVIEW: 'In review',
  RESOLVED: 'Resolved',
  DISMISSED: 'Dismissed',
  PENDING_VERIFICATION: 'Pending verification',
  SUSPENDED: 'Suspended',
  DEACTIVATED: 'Deactivated',
  RECEIVED: 'Received',
  PROCESSING: 'Processing',
  PROCESSED: 'Processed',
  RETRYABLE: 'Retryable',
  IGNORED: 'Ignored',
  OFFLINE_PENDING: 'Awaiting offline payment',
  OFFLINE_BUYER_REPORTED: 'Buyer reported payment',
  OFFLINE_ACKNOWLEDGED: 'Seller acknowledged payment',
  OFFLINE_DISPUTED: 'Offline payment disputed',
  TEST_PENDING: 'Test payment pending',
  TEST_PROCESSING: 'Test payment processing',
  TEST_SUCCEEDED: 'Test payment succeeded',
  TEST_FAILED: 'Test payment failed',
  TEST_REVIEW_REQUIRED: 'Test payment needs review',
  LIKE_NEW: 'Like new',
  GOOD: 'Good',
  FAIR: 'Fair',
  POOR: 'Poor',
};

export const prettyStatus = (value) =>
  statusLabels[value] ?? String(value ?? '').toLowerCase().replaceAll('_', ' ');

const toneGroups = {
  success: ['ACTIVE', 'COMPLETED', 'RESOLVED', 'PROCESSED', 'TEST_SUCCEEDED', 'OFFLINE_ACKNOWLEDGED', 'LIKE_NEW'],
  warning: [
    'PENDING_REVIEW',
    'PENDING_VERIFICATION',
    'REVIEW_REQUIRED',
    'IN_REVIEW',
    'PROCESSING',
    'RESERVED',
    'CONFIRMED',
    'TEST_PENDING',
    'TEST_PROCESSING',
    'TEST_REVIEW_REQUIRED',
    'OFFLINE_PENDING',
    'OFFLINE_BUYER_REPORTED',
    'RECEIVED',
    'RETRYABLE',
  ],
  danger: ['REJECTED', 'SUSPENDED', 'CANCELLED', 'TEST_FAILED', 'OFFLINE_DISPUTED'],
  neutral: ['DRAFT', 'REMOVED', 'WITHDRAWN', 'SOLD', 'EXPIRED', 'DISMISSED', 'OPEN', 'DEACTIVATED', 'IGNORED'],
};

export function statusTone(status) {
  for (const [tone, values] of Object.entries(toneGroups)) if (values.includes(status)) return tone;
  return 'neutral';
}

export const initials = (name = '') => {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((part) => part[0]).join('') || 'CC').toUpperCase();
};

export const dateTime = (value) => (value ? new Date(value).toLocaleString() : '');

export const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : '';
