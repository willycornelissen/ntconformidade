import type { RunProgressEvent } from '@ntc/core';

export function RunProgressBanner({
  event,
  onDismiss,
}: {
  readonly event: RunProgressEvent | null;
  readonly onDismiss?: () => void;
}) {
  const isFailure = event?.status === 'FAILED';
  const cls = !event
    ? ''
    : isFailure
      ? 'alert alert-danger'
      : event.step === 'COMPLETED'
        ? 'alert alert-ok'
        : 'alert alert-warn';

  return (
    <div
      className={cls || undefined}
      role={isFailure ? 'alert' : 'status'}
      aria-live={isFailure ? 'assertive' : 'polite'}
      style={
        event && onDismiss
          ? { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }
          : undefined
      }
    >
      {event ? (
        <>
          <span>
            <strong>
              [{event.dfe} / {event.step}]
            </strong>{' '}
            {event.message}
            {event.attempt !== undefined && event.maxAttempts !== undefined
              ? ` (tentativa ${event.attempt}/${event.maxAttempts})`
              : ''}
          </span>
          {onDismiss && (
            <button
              type="button"
              className="btn"
              aria-label="Fechar aviso"
              onClick={onDismiss}
            >
              Fechar
            </button>
          )}
        </>
      ) : null}
    </div>
  );
}
