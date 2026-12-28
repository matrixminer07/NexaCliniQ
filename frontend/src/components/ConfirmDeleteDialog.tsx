import { useEffect, useId, useRef, type RefObject } from 'react'

export interface ConfirmDeleteDialogProps {
  open: boolean
  itemType: string
  itemName: string
  description?: string
  confirmLabel?: string
  busy?: boolean
  fallbackFocusRef?: RefObject<HTMLElement | null>
  onCancel: () => void
  onConfirm: () => void
}

export function ConfirmDeleteDialog({
  open,
  itemType,
  itemName,
  description,
  confirmLabel,
  busy = false,
  fallbackFocusRef,
  onCancel,
  onConfirm,
}: ConfirmDeleteDialogProps) {
  const titleId = useId()
  const descId = useId()
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const onCancelRef = useRef(onCancel)
  const busyRef = useRef(busy)

  useEffect(() => {
    onCancelRef.current = onCancel
  }, [onCancel])

  useEffect(() => {
    busyRef.current = busy
  }, [busy])

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null
      const focusTimer = window.setTimeout(() => {
        cancelBtnRef.current?.focus()
      }, 0)
      return () => {
        window.clearTimeout(focusTimer)
      }
    }

    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false
      const target = previousFocusRef.current
      previousFocusRef.current = null
      const restoreTimer = window.setTimeout(() => {
        if (target && target.isConnected) {
          target.focus()
        } else if (fallbackFocusRef?.current && fallbackFocusRef.current.isConnected) {
          fallbackFocusRef.current.focus()
        }
      }, 0)
      return () => {
        window.clearTimeout(restoreTimer)
      }
    }
  }, [open, fallbackFocusRef])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) {
        event.preventDefault()
        onCancelRef.current()
        return
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        )
        if (focusable.length === 0) return
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const active = document.activeElement
        if (event.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            event.preventDefault()
            last.focus()
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) {
          onCancel()
        }
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full max-w-md rounded-2xl border border-red-400/35 bg-[#0D1626] p-5 text-ink-primary shadow-2xl"
      >
        <h3 id={titleId} className="font-display text-base font-semibold text-white">
          Delete {itemType}?
        </h3>
        <p id={descId} className="mt-2 text-sm text-ink-secondary">
          Are you sure you want to permanently delete{' '}
          <strong className="font-semibold text-white break-words">{itemName}</strong>?{' '}
          {description ?? 'This action cannot be undone.'}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn-ghost text-xs px-3 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/80"
            disabled={busy}
            onClick={() => {
              if (!busy) onCancel()
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="rounded-lg border border-red-400/50 bg-red-600/90 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
            disabled={busy}
            onClick={() => {
              if (!busy) onConfirm()
            }}
          >
            {busy ? 'Deleting...' : (confirmLabel ?? `Delete ${itemType}`)}
          </button>
        </div>
      </div>
    </div>
  )
}
