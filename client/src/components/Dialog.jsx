import React, { useEffect, useId, useRef, useState } from 'react';

export function ConfirmDialog({
  open,
  title = 'Confirm action',
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}) {
  const ref = useRef(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className="modal-dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onCancel?.();
      }}
    >
      <div className="modal-dialog__panel">
        <h2 id={titleId}>{title}</h2>
        {description && (
          <p id={descId} className="modal-dialog__desc">
            {description}
          </p>
        )}
        <div className="modal-dialog__actions">
          <button type="button" className="button" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`button ${tone === 'danger' ? 'button--danger' : 'primary'}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

export function ReasonDialog({
  open,
  title = 'Provide a reason',
  description,
  label = 'Reason',
  placeholder = 'Explain briefly…',
  confirmLabel = 'Submit',
  cancelLabel = 'Cancel',
  tone = 'primary',
  required = true,
  maxLength = 500,
  busy = false,
  onConfirm,
  onCancel,
}) {
  const ref = useRef(null);
  const titleId = useId();
  const descId = useId();
  const fieldId = useId();
  const errorId = useId();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      setValue('');
      setError('');
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = value.trim();
    if (required && !trimmed) {
      setError('Enter a reason before continuing.');
      return;
    }
    setError('');
    onConfirm?.(trimmed);
  }

  return (
    <dialog
      ref={ref}
      className="modal-dialog"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onCancel?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onCancel?.();
      }}
    >
      <form className="modal-dialog__panel" onSubmit={handleSubmit}>
        <h2 id={titleId}>{title}</h2>
        {description && (
          <p id={descId} className="modal-dialog__desc">
            {description}
          </p>
        )}
        <label htmlFor={fieldId}>
          {label}
          <textarea
            id={fieldId}
            value={value}
            maxLength={maxLength}
            placeholder={placeholder}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => {
              setValue(e.target.value);
              if (error && e.target.value.trim()) setError('');
            }}
          />
          <small className="modal-dialog__count">
            {value.length} / {maxLength}
          </small>
        </label>
        {error && (
          <p id={errorId} role="alert" className="form-error">
            {error}
          </p>
        )}
        <div className="modal-dialog__actions">
          <button type="button" className="button" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="submit"
            className={`button ${tone === 'danger' ? 'button--danger' : 'primary'}`}
            disabled={busy}
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
