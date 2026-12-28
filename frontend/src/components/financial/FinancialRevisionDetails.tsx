import { useState } from 'react'
import {
  formatCurrencyAmount,
  type FinancialRevisionRecord,
  type NoteRecord,
  type TagRecord,
} from '@/adapters'

interface Props {
  revision: FinancialRevisionRecord
  notes: NoteRecord[]
  tags: TagRecord[]
  busy: boolean
  onDuplicate: (newName: string) => Promise<void>
  onArchive: () => Promise<void>
  onAddNote: (body: string) => Promise<void>
  onDeleteNote: (noteId: string) => Promise<void>
  onAttachTag: (name: string) => Promise<void>
  onDetachTag: (tagId: string) => Promise<void>
  onExportReport: (format: 'json' | 'csv') => Promise<void>
  exportStatus: { kind: 'success' | 'error'; text: string } | null
}

export function FinancialRevisionDetails({
  revision,
  notes,
  tags,
  busy,
  onDuplicate,
  onArchive,
  onAddNote,
  onDeleteNote,
  onAttachTag,
  onDetachTag,
  onExportReport,
  exportStatus,
}: Props) {
  const [noteInput, setNoteInput] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [duplicateName, setDuplicateName] = useState(`${revision.scenario_name} (Copy)`)
  const [showDuplicate, setShowDuplicate] = useState(false)

  const { outputs } = revision

  return (
    <div className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-blue-400">
            Committed Immutable Snapshot • Rev {revision.revision_number}
          </p>
          <h3 className="mt-1 text-lg font-semibold text-white">{revision.scenario_name}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Project: <span className="text-slate-200">{revision.project_name}</span> • Saved UTC:{' '}
            <span className="font-mono text-slate-200">{revision.created_at}</span> • Method:{' '}
            <span className="font-mono text-slate-200">{outputs.method}@{outputs.method_version}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Revision ID: <span className="font-mono">{revision.revision_id}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onExportReport('csv')}
            className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
          >
            Export CSV report
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onExportReport('json')}
            className="rounded-lg border border-blue-400/35 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-100 hover:bg-blue-500/25 disabled:opacity-50"
          >
            Export JSON report
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setDuplicateName(`${revision.scenario_name} (Copy)`)
              setShowDuplicate((prev) => !prev)
            }}
            className="rounded-lg border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
          >
            Duplicate
          </button>
          {revision.scenario_status === 'active' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onArchive()}
              className="rounded-lg border border-red-400/35 bg-red-500/15 px-3 py-1.5 text-xs font-medium text-red-100 hover:bg-red-500/25 disabled:opacity-50"
            >
              Archive
            </button>
          )}
        </div>
      </div>

      {showDuplicate && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/15 bg-slate-950/70 p-3">
          <label htmlFor="fp-dup-name" className="sr-only">Duplicate scenario name</label>
          <input
            id="fp-dup-name"
            type="text"
            value={duplicateName}
            onChange={(e) => setDuplicateName(e.target.value)}
            maxLength={180}
            className="h-9 flex-1 rounded-lg border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-blue-400 focus:outline-none"
          />
          <button
            type="button"
            disabled={busy || !duplicateName.trim()}
            onClick={() => {
              void onDuplicate(duplicateName.trim()).then(() => setShowDuplicate(false))
            }}
            className="h-9 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            Confirm duplicate
          </button>
        </div>
      )}

      {exportStatus && (
        <div
          role={exportStatus.kind === 'error' ? 'alert' : 'status'}
          className={`rounded-lg border px-3 py-2 text-xs ${
            exportStatus.kind === 'error'
              ? 'border-red-400/40 bg-red-500/15 text-red-100'
              : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-100'
          }`}
        >
          {exportStatus.text}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Net Present Value ({outputs.currency})</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-white">
            {formatCurrencyAmount(outputs.npv, outputs.currency)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">
            {outputs.currency_decimals} decimal places ({outputs.currency})
          </div>
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">PV of Cash Inflows</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white">
            {formatCurrencyAmount(outputs.pv_inflows_total, outputs.currency)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">Horizon: {outputs.horizon_years} yr</div>
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Profitability Index</div>
          <div className="mt-1 font-mono text-xl font-semibold text-white">
            {outputs.profitability_index === null ? 'N/A' : outputs.profitability_index.toFixed(4)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">PV inflows / outlay</div>
        </div>

        <div className="rounded-xl border border-white/10 bg-slate-950/70 p-3.5">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">
            {outputs.rnpv !== null ? 'Legacy rNPV (0.92×)' : 'Net Undiscounted Total'}
          </div>
          <div className="mt-1 font-mono text-xl font-semibold text-white">
            {outputs.rnpv !== null
              ? formatCurrencyAmount(outputs.rnpv, outputs.currency)
              : formatCurrencyAmount(outputs.net_undiscounted_total, outputs.currency)}
          </div>
          <div className="mt-0.5 text-[10px] text-slate-500">Stored server result</div>
        </div>
      </div>

      {/* Discounted Cash Flow Schedule */}
      <div className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/50">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead className="border-b border-white/10 text-[11px] uppercase tracking-wide text-slate-400">
            <tr>
              <th className="px-3 py-2">Year</th>
              <th className="px-3 py-2">Cash Flow ({outputs.currency})</th>
              <th className="px-3 py-2">Discount Factor (1+r)^t</th>
              <th className="px-3 py-2">Present Value ({outputs.currency})</th>
              <th className="px-3 py-2">Cumulative PV ({outputs.currency})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5 font-mono text-slate-200">
            {outputs.schedule.map((row) => (
              <tr key={row.year}>
                <td className="px-3 py-2">{row.year}</td>
                <td className="px-3 py-2">{formatCurrencyAmount(row.cash_flow, outputs.currency)}</td>
                <td className="px-3 py-2">{row.discount_factor}</td>
                <td className="px-3 py-2">{formatCurrencyAmount(row.present_value, outputs.currency)}</td>
                <td className="px-3 py-2">{formatCurrencyAmount(row.cumulative_pv, outputs.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <details className="rounded-lg border border-white/10 bg-slate-950/40 p-3 text-xs text-slate-400">
        <summary className="cursor-pointer select-none font-semibold text-slate-200 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
          Technical provenance &amp; formula details
        </summary>
        <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
          <dl className="grid gap-1.5 sm:grid-cols-2 text-[11px]">
            <div>
              <dt className="text-slate-500">Owner ID</dt>
              <dd className="font-mono text-slate-300 break-all">{revision.owner_id}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Computed by</dt>
              <dd className="font-mono text-slate-300">{outputs.computed_by}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Exact unrounded NPV</dt>
              <dd className="font-mono text-slate-300 break-all">{outputs.npv_exact}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Idempotency key</dt>
              <dd className="font-mono text-slate-300 break-all">{revision.idempotency_key ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Scenario ID</dt>
              <dd className="font-mono text-slate-300 break-all">{revision.scenario_id}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Computed at (UTC)</dt>
              <dd className="font-mono text-slate-300">{outputs.computed_at_utc}</dd>
            </div>
          </dl>
          <div>
            <p className="font-semibold text-slate-300">Formula &amp; rounding</p>
            <p className="mt-1 font-mono text-[11px] text-slate-300">{outputs.formula}</p>
            <p className="mt-1">{outputs.rounding_rule}</p>
          </div>
          {outputs.assumptions.length > 0 ? (
            <div>
              <p className="font-semibold text-slate-300">Stored assumptions</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {outputs.assumptions.map((item, idx) => (
                  <li key={idx}>{item}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {typeof revision.inputs.duplicated_from_scenario_id === 'string' ? (
            <p className="text-[11px] text-blue-200/80">
              Duplicated from scenario{' '}
              <span className="font-mono">{revision.inputs.duplicated_from_scenario_id}</span>
              {typeof revision.inputs.duplicated_from_revision_num === 'number'
                ? ` (rev ${revision.inputs.duplicated_from_revision_num})`
                : ''}
              .
            </p>
          ) : null}
        </div>
      </details>

      {/* Tags & Notes */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2 rounded-xl border border-white/10 bg-slate-950/50 p-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-300">Scenario Tags</h4>
          <div className="flex flex-wrap gap-1.5">
            {tags.length === 0 ? (
              <span className="text-xs text-slate-500">No tags attached.</span>
            ) : (
              tags.map((tag) => (
                <span
                  key={tag.id}
                  className="inline-flex items-center gap-1.5 rounded border border-blue-400/30 bg-blue-500/15 px-2 py-0.5 text-xs text-blue-100"
                >
                  {tag.name}
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag.name}`}
                    disabled={busy}
                    onClick={() => void onDetachTag(tag.id)}
                    className="text-blue-200 hover:text-white"
                  >
                    ×
                  </button>
                </span>
              ))
            )}
          </div>
          <form
            className="flex gap-2 pt-1"
            onSubmit={(e) => {
              e.preventDefault()
              const cleaned = tagInput.trim()
              if (!cleaned) return
              void onAttachTag(cleaned).then(() => setTagInput(''))
            }}
          >
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              placeholder="Add tag (e.g. phase-2)"
              maxLength={64}
              disabled={busy}
              className="h-8 flex-1 rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !tagInput.trim()}
              className="h-8 rounded-lg border border-white/20 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              Add
            </button>
          </form>
        </div>

        <div className="space-y-2 rounded-xl border border-white/10 bg-slate-950/50 p-4">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-300">Scenario Notes</h4>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const cleaned = noteInput.trim()
              if (!cleaned) return
              void onAddNote(cleaned).then(() => setNoteInput(''))
            }}
          >
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Record rationale or assumption note"
              maxLength={8000}
              disabled={busy}
              className="h-8 flex-1 rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
            />
            <button
              type="submit"
              disabled={busy || !noteInput.trim()}
              className="h-8 rounded-lg border border-white/20 bg-white/5 px-3 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
            >
              Save note
            </button>
          </form>
          <div className="max-h-40 space-y-1.5 overflow-y-auto pt-1">
            {notes.length === 0 ? (
              <p className="text-xs text-slate-500">No notes yet.</p>
            ) : (
              notes.map((note) => (
                <div key={note.id} className="flex items-start justify-between gap-2 rounded-lg border border-white/10 bg-slate-900/70 p-2 text-xs">
                  <div>
                    <p className="text-slate-200">{note.body}</p>
                    <p className="mt-0.5 text-[10px] text-slate-500">{new Date(note.created_at).toLocaleString()}</p>
                  </div>
                  <button
                    type="button"
                    aria-label="Delete note"
                    disabled={busy}
                    onClick={() => void onDeleteNote(note.id)}
                    className="text-slate-400 hover:text-red-300"
                  >
                    ×
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
