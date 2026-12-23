import type { AdapterError, LoadStatus } from '@/adapters'
import { formatUserError } from '@/adapters'

interface DataStateBannerProps {
  status: LoadStatus
  error?: AdapterError | null
  emptyTitle?: string
  emptyMessage?: string
  lastUpdatedAt?: number | null
  onRetry?: () => void
  onSignIn?: () => void
}

export function DataStateBanner({
  status,
  error = null,
  emptyTitle = 'No data available',
  emptyMessage = 'No records were returned for this view yet.',
  lastUpdatedAt = null,
  onRetry,
  onSignIn,
}: DataStateBannerProps) {
  if (status === 'idle' || status === 'success' || status === 'loading') {
    return null
  }

  if (status === 'stale') {
    const stamp = lastUpdatedAt ? new Date(lastUpdatedAt).toLocaleString() : 'an earlier session'
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100"
      >
        <span>
          Showing cached data from {stamp}. Refresh failed: {error ? formatUserError(error) : 'backend unreachable.'}
        </span>
        {onRetry ? (
          <button type="button" className="btn-ghost text-xs" onClick={onRetry}>
            Retry
          </button>
        ) : null}
      </div>
    )
  }

  if (status === 'empty') {
    return (
      <div
        role="status"
        className="rounded-xl border border-line bg-surface-1 px-6 py-8 text-center"
      >
        <p className="text-sm font-medium text-ink-primary">{emptyTitle}</p>
        <p className="mt-1 text-xs text-ink-secondary">{emptyMessage}</p>
      </div>
    )
  }

  if (status === 'unauthorized') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
      >
        <span>{error ? formatUserError(error) : 'Your session has expired or you are not authorized to view this data.'}</span>
        {onSignIn ? (
          <button type="button" className="btn-ghost text-xs" onClick={onSignIn}>
            Sign in
          </button>
        ) : null}
      </div>
    )
  }

  const isMissingConfig = error?.kind === 'missing_config'
  const isUnavailable = error?.kind === 'unavailable'

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/40 bg-red-500/10 px-4 py-3 text-sm text-red-100"
    >
      <div>
        <div className="font-medium">
          {isMissingConfig
            ? 'Configuration required'
            : isUnavailable
              ? 'Service unavailable'
              : 'Unable to load data'}
        </div>
        <div className="mt-0.5 text-xs text-red-100/90">
          {error ? formatUserError(error) : 'An unexpected error prevented this view from loading.'}
        </div>
      </div>
      {onRetry ? (
        <button type="button" className="btn-ghost text-xs" onClick={onRetry}>
          Retry
        </button>
      ) : null}
    </div>
  )
}
