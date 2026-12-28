import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AdapterError,
  buildFinancialReportDocument,
  createDownloadGuard,
  createFinancialPlanningAdapter,
  createIdempotencyKey,
  formatCurrencyAmount,
  legacyRampInputSchema,
  parseFiniteDecimalInput,
  redactSignedUrls,
  sanitizeReportFilename,
  serializeFinancialReportCsv,
  serializeFinancialReportJson,
  sha256Hex,
  simpleAnnualInputSchema,
  triggerPrivateReportBlobDownload,
  validateFinancialReportContent,
  type FinancialMethod,
  type FinancialRevisionRecord,
  type LegacyRampInput,
  type NoteRecord,
  type ProjectRecord,
  type SimpleAnnualInput,
  type SupportedCurrency,
  type TagRecord,
} from '@/adapters'
import { FinancialComparePanel } from '@/components/financial/FinancialComparePanel'
import { FinancialRevisionDetails } from '@/components/financial/FinancialRevisionDetails'
import {
  FinancialScenarioForm,
  type LegacyFormFields,
  type SimpleFormFields,
} from '@/components/financial/FinancialScenarioForm'
import { useAuth } from '@/contexts/AuthContext'
import { supabase } from '@/lib/supabaseClient'
import { useAppStore } from '@/store'

const PAGE_SIZE = 10

const EMPTY_SIMPLE_FIELDS: SimpleFormFields = {
  currency: 'USD',
  initialOutlay: '',
  discountRatePct: '',
  cashFlows: [''],
}

const EMPTY_LEGACY_FIELDS: LegacyFormFields = {
  currency: 'USD',
  capex: '',
  peakRevenue: '',
  successProbability: '',
  discountRatePct: '',
  years: '',
}

interface FilterState {
  projectId: string
  method: FinancialMethod | 'all'
  status: 'active' | 'archived' | 'all'
  tagId: string
  search: string
  dateFrom: string
  dateTo: string
}

const INITIAL_FILTERS: FilterState = {
  projectId: '',
  method: 'all',
  status: 'active',
  tagId: '',
  search: '',
  dateFrom: '',
  dateTo: '',
}

function isSupportedCurrency(value: unknown): value is SupportedCurrency {
  return (
    value === 'USD' ||
    value === 'EUR' ||
    value === 'GBP' ||
    value === 'CHF' ||
    value === 'CAD' ||
    value === 'AUD' ||
    value === 'SGD' ||
    value === 'INR' ||
    value === 'JPY' ||
    value === 'KRW'
  )
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return ['']
  return value.map((item) => (item === null || item === undefined ? '' : String(item)))
}

function hydrateFormFromRevision(rev: FinancialRevisionRecord): {
  method: FinancialMethod
  simple: SimpleFormFields
  legacy: LegacyFormFields
} {
  const inputs = rev.inputs
  const currency: SupportedCurrency = isSupportedCurrency(inputs.currency)
    ? inputs.currency
    : rev.currency

  if (rev.method === 'legacy_ramp_npv') {
    return {
      method: 'legacy_ramp_npv',
      simple: { ...EMPTY_SIMPLE_FIELDS, currency },
      legacy: {
        currency,
        capex: inputs.capex !== undefined && inputs.capex !== null ? String(inputs.capex) : '',
        peakRevenue:
          inputs.peak_revenue !== undefined && inputs.peak_revenue !== null
            ? String(inputs.peak_revenue)
            : '',
        successProbability:
          inputs.success_probability !== undefined && inputs.success_probability !== null
            ? String(inputs.success_probability)
            : '',
        discountRatePct:
          inputs.discount_rate_pct !== undefined && inputs.discount_rate_pct !== null
            ? String(inputs.discount_rate_pct)
            : '',
        years: inputs.years !== undefined && inputs.years !== null ? String(inputs.years) : '',
      },
    }
  }

  return {
    method: 'simple_annual_npv',
    simple: {
      currency,
      initialOutlay:
        inputs.initial_outlay !== undefined && inputs.initial_outlay !== null
          ? String(inputs.initial_outlay)
          : '',
      discountRatePct:
        inputs.discount_rate_pct !== undefined && inputs.discount_rate_pct !== null
          ? String(inputs.discount_rate_pct)
          : '',
      cashFlows: readStringArray(inputs.annual_cash_flows),
    },
    legacy: { ...EMPTY_LEGACY_FIELDS, currency },
  }
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof AdapterError) {
    const raw = error.actionHint ? `${error.message} ${error.actionHint}` : error.message
    return redactSignedUrls(raw)
  }
  if (error instanceof Error && error.message.trim()) {
    return redactSignedUrls(error.message)
  }
  return fallback
}

function sanitizeFilenameSegment(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return cleaned.slice(0, 48) || 'scenario'
}

export function FinancialPlanningTab() {
  const { configured, isAuthenticated, user, missingConfigKeys } = useAuth()
  const pendingOpenScenarioId = useAppStore((s) => s.pendingOpenScenarioId)
  const setPendingOpenScenarioId = useAppStore((s) => s.setPendingOpenScenarioId)
  const adapter = useMemo(() => createFinancialPlanningAdapter(supabase), [])

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  )

  const [projects, setProjects] = useState<ProjectRecord[]>([])
  const [allTags, setAllTags] = useState<TagRecord[]>([])
  const [revisions, setRevisions] = useState<FinancialRevisionRecord[]>([])
  const [totalRevisions, setTotalRevisions] = useState(0)
  const [page, setPage] = useState(1)

  const [draftFilters, setDraftFilters] = useState<FilterState>(INITIAL_FILTERS)
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(INITIAL_FILTERS)

  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Project creation / archiving state
  const [newProjectName, setNewProjectName] = useState('')
  const [creatingProject, setCreatingProject] = useState(false)
  const [archivingProject, setArchivingProject] = useState(false)
  const pendingProjectKeyRef = useRef<string | null>(null)

  // Scenario editor state
  const [selectedProjectId, setSelectedProjectId] = useState('')
  const [activeScenarioId, setActiveScenarioId] = useState<string | null>(null)
  const [activeScenarioStatus, setActiveScenarioStatus] = useState<'active' | 'archived' | null>(null)
  const [expectedRevisionNum, setExpectedRevisionNum] = useState<number | null>(null)
  const [viewingHistoricalRevision, setViewingHistoricalRevision] = useState<number | null>(null)
  const [scenarioName, setScenarioName] = useState('')
  const [scenarioDescription, setScenarioDescription] = useState('')
  const [changeSummary, setChangeSummary] = useState('')
  const [method, setMethod] = useState<FinancialMethod>('simple_annual_npv')
  const [simpleFields, setSimpleFields] = useState<SimpleFormFields>(EMPTY_SIMPLE_FIELDS)
  const [legacyFields, setLegacyFields] = useState<LegacyFormFields>(EMPTY_LEGACY_FIELDS)

  // Idempotency key is preserved across retries of unchanged inputs
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null)
  const pendingIdempotencyKeyRef = useRef<string | null>(null)

  const [saving, setSaving] = useState(false)
  const [detailBusy, setDetailBusy] = useState(false)
  const [conflictError, setConflictError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null)

  // Reopened revision details state
  const [selectedRevision, setSelectedRevision] = useState<FinancialRevisionRecord | null>(null)
  const [selectedNotes, setSelectedNotes] = useState<NoteRecord[]>([])
  const [selectedTags, setSelectedTags] = useState<TagRecord[]>([])
  const [exportStatus, setExportStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)

  // Side-by-side comparison state (max 4 revisions)
  const [compareRevisions, setCompareRevisions] = useState<FinancialRevisionRecord[]>([])
  const [baselineRevisionId, setBaselineRevisionId] = useState<string | null>(null)

  // Retryable handoff state when opening a scenario from Saved Scenarios fails
  const [retryOpenScenarioId, setRetryOpenScenarioId] = useState<string | null>(null)
  const [openingScenario, setOpeningScenario] = useState(false)

  // Unsaved-edit guard for Open / Start new / Reload actions
  const [savedEditorSnapshot, setSavedEditorSnapshot] = useState<string>(() =>
    JSON.stringify({
      activeScenarioId: null,
      selectedProjectId: '',
      scenarioName: '',
      scenarioDescription: '',
      changeSummary: '',
      method: 'simple_annual_npv',
      simpleFields: EMPTY_SIMPLE_FIELDS,
      legacyFields: EMPTY_LEGACY_FIELDS,
    })
  )
  const [pendingSwitchAction, setPendingSwitchAction] = useState<{
    label: string
    run: () => void
  } | null>(null)

  // Double-click / overlapping mutation, download, and scenario-open guards
  const inFlightRef = useRef(false)
  const downloadGuardRef = useRef(createDownloadGuard())
  const mountedRef = useRef(true)
  const openRequestSeqRef = useRef(0)
  const beginOpenRequest = useCallback((opening = false) => {
    setOpeningScenario(opening)
    return ++openRequestSeqRef.current
  }, [])
  const workspaceRequestSeqRef = useRef(0)
  const isDirtyRef = useRef(false)
  const hasHydratedProjectDefaultRef = useRef(false)
  const retryOpenScenarioIdRef = useRef<string | null>(null)

  useEffect(() => {
    retryOpenScenarioIdRef.current = retryOpenScenarioId
  }, [retryOpenScenarioId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const clearPendingSaveKey = useCallback(() => {
    pendingIdempotencyKeyRef.current = null
    setPendingIdempotencyKey(null)
  }, [])

  const resetSaveMessages = useCallback(() => {
    setFormError(null)
    setConflictError(null)
    setSaveSuccess(null)
  }, [])

  useEffect(() => {
    function handleOnline() {
      setIsOnline(true)
    }
    function handleOffline() {
      setIsOnline(false)
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  // Clear private state on sign-out or user switch
  useEffect(() => {
    if (!isAuthenticated || !user?.id) {
      beginOpenRequest()
      workspaceRequestSeqRef.current += 1
      setProjects([])
      setAllTags([])
      setRevisions([])
      setTotalRevisions(0)
      setSelectedRevision(null)
      setSelectedNotes([])
      setSelectedTags([])
      setCompareRevisions([])
      setBaselineRevisionId(null)
      setRetryOpenScenarioId(null)
      setPendingSwitchAction(null)
      setSelectedProjectId('')
      setActiveScenarioId(null)
      setActiveScenarioStatus(null)
      setExpectedRevisionNum(null)
      setViewingHistoricalRevision(null)
      hasHydratedProjectDefaultRef.current = false
      clearPendingSaveKey()
    }
  }, [beginOpenRequest, clearPendingSaveKey, isAuthenticated, user?.id])

  const currentEditorSnapshot = useMemo(
    () =>
      JSON.stringify({
        activeScenarioId,
        selectedProjectId,
        scenarioName,
        scenarioDescription,
        changeSummary,
        method,
        simpleFields,
        legacyFields,
      }),
    [
      activeScenarioId,
      changeSummary,
      legacyFields,
      method,
      scenarioDescription,
      scenarioName,
      selectedProjectId,
      simpleFields,
    ]
  )

  const isEditorDirty = currentEditorSnapshot !== savedEditorSnapshot
  useEffect(() => {
    isDirtyRef.current = isEditorDirty
  }, [isEditorDirty])

  const captureSnapshot = useCallback(
    (snap: {
      activeScenarioId: string | null
      selectedProjectId: string
      scenarioName: string
      scenarioDescription: string
      changeSummary: string
      method: FinancialMethod
      simpleFields: SimpleFormFields
      legacyFields: LegacyFormFields
    }) => {
      setSavedEditorSnapshot(JSON.stringify(snap))
    },
    []
  )

  const loadScenarioMeta = useCallback(
    async (scenarioId: string, requestSeq?: number) => {
      const [notes, tags] = await Promise.all([
        adapter.listNotesForScenario(scenarioId),
        adapter.listScenarioTags(scenarioId),
      ])
      if (!mountedRef.current) return
      if (requestSeq !== undefined && openRequestSeqRef.current !== requestSeq) return
      setSelectedNotes(notes)
      setSelectedTags(tags)
    },
    [adapter]
  )

  const refreshWorkspace = useCallback(
    async (options?: { targetPage?: number; filters?: FilterState; keepSelectedRevisionId?: string | null }) => {
      if (!configured || !isAuthenticated) return
      const reqSeq = ++workspaceRequestSeqRef.current
      const nextPage = options?.targetPage ?? page
      const nextFilters = options?.filters ?? appliedFilters

      setLoading(true)
      if (!retryOpenScenarioIdRef.current) {
        setLoadError(null)
      }
      try {
        const [projectRows, tagRows, historyRes] = await Promise.all([
          adapter.listProjects(false),
          adapter.listAllTags(),
          adapter.listRevisions({
            projectId: nextFilters.projectId || undefined,
            method: nextFilters.method,
            status: nextFilters.status,
            tagId: nextFilters.tagId || undefined,
            search: nextFilters.search || undefined,
            dateFrom: nextFilters.dateFrom || undefined,
            dateTo: nextFilters.dateTo || undefined,
            page: nextPage,
            pageSize: PAGE_SIZE,
          }),
        ])

        if (!mountedRef.current || workspaceRequestSeqRef.current !== reqSeq) return

        setProjects(projectRows)
        setAllTags(tagRows)
        setRevisions(historyRes.items)
        setTotalRevisions(historyRes.total)
        setPage(historyRes.page)

        setSelectedProjectId((prev) => {
          const next =
            prev && projectRows.some((p) => p.id === prev)
              ? prev
              : projectRows[0]?.id ?? ''
          // Keep initial default project selection from marking a blank editor dirty.
          if (!hasHydratedProjectDefaultRef.current && next !== prev) {
            hasHydratedProjectDefaultRef.current = true
            captureSnapshot({
              activeScenarioId: null,
              selectedProjectId: next,
              scenarioName: '',
              scenarioDescription: '',
              changeSummary: '',
              method: 'simple_annual_npv',
              simpleFields: EMPTY_SIMPLE_FIELDS,
              legacyFields: EMPTY_LEGACY_FIELDS,
            })
          }
          return next
        })

        // Refresh compared revisions if present on the fetched page
        setCompareRevisions((prev) =>
          prev.map((item) => historyRes.items.find((r) => r.revision_id === item.revision_id) ?? item)
        )

        if (options?.keepSelectedRevisionId) {
          const match = historyRes.items.find((r) => r.revision_id === options.keepSelectedRevisionId)
          if (match) {
            const metaSeq = beginOpenRequest()
            setSelectedRevision(match)
            setActiveScenarioStatus(match.scenario_status)
            setExpectedRevisionNum(match.current_revision_num)
            await loadScenarioMeta(match.scenario_id, metaSeq)
          }
        }
      } catch (err) {
        if (!mountedRef.current || workspaceRequestSeqRef.current !== reqSeq) return
        setLoadError(formatErrorMessage(err, 'Failed to load financial planning workspace.'))
      } finally {
        if (mountedRef.current && workspaceRequestSeqRef.current === reqSeq) {
          setLoading(false)
        }
      }
    },
    [adapter, appliedFilters, beginOpenRequest, captureSnapshot, configured, isAuthenticated, loadScenarioMeta, page]
  )

  useEffect(() => {
    if (!configured || !isAuthenticated) return
    void refreshWorkspace()
  }, [configured, isAuthenticated, page, appliedFilters, refreshWorkspace])

  const commitOpenRevision = useCallback(
    async (rev: FinancialRevisionRecord, inheritedSeq?: number) => {
      const requestSeq = inheritedSeq ?? beginOpenRequest()
      if (!mountedRef.current || openRequestSeqRef.current !== requestSeq) return
      setPendingSwitchAction(null)
      setRetryOpenScenarioId(null)
      setLoadError(null)
      resetSaveMessages()
      clearPendingSaveKey()
      setExportStatus(null)
      const hydrated = hydrateFormFromRevision(rev)
      setSelectedProjectId(rev.project_id)
      setActiveScenarioId(rev.scenario_id)
      setActiveScenarioStatus(rev.scenario_status)
      setExpectedRevisionNum(rev.current_revision_num)
      setViewingHistoricalRevision(rev.revision_number)
      setScenarioName(rev.scenario_name)
      setScenarioDescription(rev.scenario_description)
      setChangeSummary('')
      setMethod(hydrated.method)
      setSimpleFields(hydrated.simple)
      setLegacyFields(hydrated.legacy)
      setSelectedRevision(rev)
      setSelectedNotes([])
      setSelectedTags([])
      hasHydratedProjectDefaultRef.current = true
      captureSnapshot({
        activeScenarioId: rev.scenario_id,
        selectedProjectId: rev.project_id,
        scenarioName: rev.scenario_name,
        scenarioDescription: rev.scenario_description,
        changeSummary: '',
        method: hydrated.method,
        simpleFields: hydrated.simple,
        legacyFields: hydrated.legacy,
      })
      try {
        await loadScenarioMeta(rev.scenario_id, requestSeq)
      } catch (err) {
        if (mountedRef.current && openRequestSeqRef.current === requestSeq) {
          setExportStatus({
            kind: 'error',
            text: formatErrorMessage(err, 'Opened revision, but failed to load its notes and tags.'),
          })
        }
      }
    },
    [beginOpenRequest, captureSnapshot, clearPendingSaveKey, loadScenarioMeta, resetSaveMessages]
  )

  const openRevision = useCallback(
    async (rev: FinancialRevisionRecord, options?: { inheritedSeq?: number; bypassDirtyGuard?: boolean }) => {
      if (!options?.bypassDirtyGuard && isDirtyRef.current && activeScenarioId !== rev.scenario_id) {
        setPendingSwitchAction({
          label: `open "${rev.scenario_name}" (v${rev.revision_number})`,
          run: () => {
            void commitOpenRevision(rev)
          },
        })
        return
      }
      await commitOpenRevision(rev, options?.inheritedSeq)
    },
    [activeScenarioId, commitOpenRevision]
  )

  const fetchAndOpenScenarioById = useCallback(
    async (targetId: string, options?: { bypassDirtyGuard?: boolean }) => {
      if (!configured || !isAuthenticated) return
      const requestSeq = beginOpenRequest(true)
      setRetryOpenScenarioId(null)
      setLoadError(null)
      try {
        const res = await adapter.listRevisions({
          scenarioId: targetId,
          status: 'all',
          page: 1,
          pageSize: 1,
        })
        if (!mountedRef.current || openRequestSeqRef.current !== requestSeq) return
        const row = res.items[0]
        if (!row) {
          setRetryOpenScenarioId(targetId)
          setLoadError('No saved revisions were found for the selected scenario.')
          return
        }
        await openRevision(row, {
          inheritedSeq: requestSeq,
          bypassDirtyGuard: options?.bypassDirtyGuard,
        })
      } catch (err) {
        if (mountedRef.current && openRequestSeqRef.current === requestSeq) {
          setRetryOpenScenarioId(targetId)
          setLoadError(formatErrorMessage(err, 'Unable to open selected scenario.'))
        }
      } finally {
        if (mountedRef.current && openRequestSeqRef.current === requestSeq) {
          setOpeningScenario(false)
        }
      }
    },
    [adapter, beginOpenRequest, configured, isAuthenticated, openRevision]
  )

  useEffect(() => {
    if (!pendingOpenScenarioId || !configured || !isAuthenticated) return
    const targetId = useAppStore.getState().pendingOpenScenarioId
    if (!targetId) return
    setPendingOpenScenarioId(null)
    void fetchAndOpenScenarioById(targetId)
  }, [configured, fetchAndOpenScenarioById, isAuthenticated, pendingOpenScenarioId, setPendingOpenScenarioId])

  function commitStartNewScenario() {
    beginOpenRequest()
    setPendingSwitchAction(null)
    setRetryOpenScenarioId(null)
    resetSaveMessages()
    clearPendingSaveKey()
    setActiveScenarioId(null)
    setActiveScenarioStatus(null)
    setExpectedRevisionNum(null)
    setViewingHistoricalRevision(null)
    setScenarioName('')
    setScenarioDescription('')
    setChangeSummary('')
    setMethod('simple_annual_npv')
    setSimpleFields(EMPTY_SIMPLE_FIELDS)
    setLegacyFields(EMPTY_LEGACY_FIELDS)
    captureSnapshot({
      activeScenarioId: null,
      selectedProjectId,
      scenarioName: '',
      scenarioDescription: '',
      changeSummary: '',
      method: 'simple_annual_npv',
      simpleFields: EMPTY_SIMPLE_FIELDS,
      legacyFields: EMPTY_LEGACY_FIELDS,
    })
  }

  function handleStartNewScenario() {
    if (isEditorDirty) {
      setPendingSwitchAction({
        label: 'start a new scenario',
        run: () => commitStartNewScenario(),
      })
      return
    }
    commitStartNewScenario()
  }

  function handleApplyReferenceExample() {
    resetSaveMessages()
    clearPendingSaveKey()
    setMethod('simple_annual_npv')
    setSimpleFields({
      currency: 'USD',
      initialOutlay: '100',
      discountRatePct: '10',
      cashFlows: ['110'],
    })
    if (!scenarioName.trim()) {
      setScenarioName('Reference zero-NPV check (100 / 110 / 10%)')
    }
    if (!changeSummary.trim()) {
      setChangeSummary('Reference verification: -100 + 110 / 1.10 = 0.00')
    }
  }

  async function handleCreateProject() {
    const trimmed = newProjectName.trim()
    if (!trimmed || inFlightRef.current) return
    inFlightRef.current = true
    setCreatingProject(true)
    setFormError(null)
    setSaveSuccess(null)
    try {
      const key = pendingProjectKeyRef.current ?? createIdempotencyKey('prj')
      pendingProjectKeyRef.current = key
      const created = await adapter.createProject({
        name: trimmed,
        idempotencyKey: key,
      })
      pendingProjectKeyRef.current = null
      setNewProjectName('')
      await refreshWorkspace({ targetPage: 1 })
      setSelectedProjectId(created.id)
      setSaveSuccess(`Project "${created.name}" created and confirmed in Supabase.`)
    } catch (err) {
      setFormError(formatErrorMessage(err, 'Failed to create project.'))
    } finally {
      setCreatingProject(false)
      inFlightRef.current = false
    }
  }

  async function handleArchiveProject() {
    if (!selectedProjectId || inFlightRef.current) return
    const targetProject = projects.find((p) => p.id === selectedProjectId)
    inFlightRef.current = true
    setArchivingProject(true)
    setFormError(null)
    setSaveSuccess(null)
    try {
      await adapter.archiveProject(selectedProjectId)
      if (selectedRevision?.project_id === selectedProjectId) {
        setActiveScenarioStatus('archived')
      }
      await refreshWorkspace({ targetPage: 1 })
      setSaveSuccess(
        `Project "${targetProject?.name ?? 'Selected project'}" archived. Existing revisions remain preserved as read-only records.`
      )
    } catch (err) {
      setFormError(formatErrorMessage(err, 'Failed to archive project.'))
    } finally {
      setArchivingProject(false)
      inFlightRef.current = false
    }
  }

  function buildValidatedPayload():
    | { ok: true; inputs: SimpleAnnualInput | LegacyRampInput }
    | { ok: false; message: string } {
    if (method === 'simple_annual_npv') {
      const outlay = parseFiniteDecimalInput(simpleFields.initialOutlay, 'Initial outlay')
      if (!outlay.ok) return { ok: false, message: outlay.error }
      const rate = parseFiniteDecimalInput(simpleFields.discountRatePct, 'Discount rate (%)')
      if (!rate.ok) return { ok: false, message: rate.error }

      const parsedFlows: number[] = []
      for (let i = 0; i < simpleFields.cashFlows.length; i += 1) {
        const cf = parseFiniteDecimalInput(simpleFields.cashFlows[i] ?? '', `Year ${i + 1} cash flow`)
        if (!cf.ok) return { ok: false, message: cf.error }
        parsedFlows.push(cf.value)
      }

      const checked = simpleAnnualInputSchema.safeParse({
        currency: simpleFields.currency,
        initial_outlay: outlay.value,
        annual_cash_flows: parsedFlows,
        discount_rate_pct: rate.value,
      })
      if (!checked.success) {
        return { ok: false, message: checked.error.issues[0]?.message ?? 'Invalid simple annual inputs.' }
      }
      return { ok: true, inputs: checked.data }
    }

    const capex = parseFiniteDecimalInput(legacyFields.capex, 'Capex')
    if (!capex.ok) return { ok: false, message: capex.error }
    const peak = parseFiniteDecimalInput(legacyFields.peakRevenue, 'Peak annual revenue')
    if (!peak.ok) return { ok: false, message: peak.error }
    const prob = parseFiniteDecimalInput(legacyFields.successProbability, 'Success probability')
    if (!prob.ok) return { ok: false, message: prob.error }
    const rate = parseFiniteDecimalInput(legacyFields.discountRatePct, 'Discount rate (%)')
    if (!rate.ok) return { ok: false, message: rate.error }
    const years = parseFiniteDecimalInput(legacyFields.years, 'Horizon (years)')
    if (!years.ok) return { ok: false, message: years.error }

    const checked = legacyRampInputSchema.safeParse({
      currency: legacyFields.currency,
      capex: capex.value,
      peak_revenue: peak.value,
      success_probability: prob.value,
      discount_rate_pct: rate.value,
      years: years.value,
    })
    if (!checked.success) {
      return { ok: false, message: checked.error.issues[0]?.message ?? 'Invalid legacy ramp inputs.' }
    }
    return { ok: true, inputs: checked.data }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (inFlightRef.current) return

    resetSaveMessages()
    if (!selectedProjectId) {
      setFormError('Create or select a project before saving a scenario.')
      return
    }
    if (!scenarioName.trim()) {
      setFormError('Scenario name is required.')
      return
    }
    if (activeScenarioStatus === 'archived') {
      setFormError('Archived scenarios are read-only. Duplicate this scenario to edit a copy.')
      return
    }

    const payloadCheck = buildValidatedPayload()
    if (!payloadCheck.ok) {
      setFormError(payloadCheck.message)
      return
    }

    // Reuse preserved key when retrying a failed/offline save; otherwise generate a new one.
    const idempotencyKey = pendingIdempotencyKeyRef.current ?? createIdempotencyKey('npv')
    pendingIdempotencyKeyRef.current = idempotencyKey
    setPendingIdempotencyKey(idempotencyKey)

    inFlightRef.current = true
    setSaving(true)
    try {
      const committed = await adapter.saveFinancialRevision({
        projectId: selectedProjectId,
        scenarioId: activeScenarioId,
        name: scenarioName.trim(),
        description: scenarioDescription.trim(),
        method,
        inputs: payloadCheck.inputs,
        changeSummary: changeSummary.trim(),
        expectedRevisionNum: activeScenarioId ? expectedRevisionNum : null,
        idempotencyKey,
      })

      // Re-fetch authoritative revision record + list from Supabase before confirming success.
      const refetch = await adapter.listRevisions({
        scenarioId: committed.scenario_id,
        status: 'all',
        page: 1,
        pageSize: 1,
      })
      const confirmedRow = refetch.items[0] ?? null

      await refreshWorkspace({ targetPage: 1 })

      if (confirmedRow) {
        const metaSeq = beginOpenRequest()
        const hydrated = hydrateFormFromRevision(confirmedRow)
        setSelectedRevision(confirmedRow)
        setActiveScenarioId(confirmedRow.scenario_id)
        setActiveScenarioStatus(confirmedRow.scenario_status)
        setExpectedRevisionNum(confirmedRow.current_revision_num)
        setViewingHistoricalRevision(confirmedRow.revision_number)
        setChangeSummary('')
        captureSnapshot({
          activeScenarioId: confirmedRow.scenario_id,
          selectedProjectId: confirmedRow.project_id,
          scenarioName: confirmedRow.scenario_name,
          scenarioDescription: confirmedRow.scenario_description,
          changeSummary: '',
          method: hydrated.method,
          simpleFields: hydrated.simple,
          legacyFields: hydrated.legacy,
        })
        await loadScenarioMeta(confirmedRow.scenario_id, metaSeq)
      }

      clearPendingSaveKey()
      const replaySuffix = committed.replayed ? ' (idempotent replay — no duplicate created)' : ''
      const formattedNpv = formatCurrencyAmount(committed.outputs.npv, committed.outputs.currency)
      setSaveSuccess(
        `Committed revision ${committed.revision_number} • Server NPV: ${formattedNpv} (${committed.outputs.currency})${replaySuffix}.`
      )
    } catch (err) {
      if (err instanceof AdapterError && err.code === 'CONCURRENT_EDIT') {
        setConflictError(err.message)
        clearPendingSaveKey()
      } else {
        setFormError(formatErrorMessage(err, 'Unable to save revision. Your inputs and retry key were preserved.'))
      }
    } finally {
      setSaving(false)
      inFlightRef.current = false
    }
  }

  async function handleReloadLatest() {
    if (!activeScenarioId || inFlightRef.current) return
    inFlightRef.current = true
    setLoading(true)
    try {
      const latest = await adapter.listRevisions({
        scenarioId: activeScenarioId,
        status: 'all',
        page: 1,
        pageSize: 1,
      })
      const row = latest.items[0]
      if (!row) {
        setFormError('Could not find the latest revision for this scenario.')
        return
      }
      await openRevision(row, { bypassDirtyGuard: true })
      setSaveSuccess(`Reloaded latest committed revision ${row.revision_number}.`)
    } catch (err) {
      setFormError(formatErrorMessage(err, 'Failed to reload latest revision.'))
    } finally {
      setLoading(false)
      inFlightRef.current = false
    }
  }

  async function handleDuplicate(newName: string) {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      const duplicated = await adapter.duplicateScenario({
        sourceScenarioId: selectedRevision.scenario_id,
        newName,
        sourceRevisionId: selectedRevision.revision_id,
        idempotencyKey: createIdempotencyKey('dup'),
      })
      const latest = await adapter.listRevisions({
        scenarioId: duplicated.scenario_id,
        status: 'all',
        page: 1,
        pageSize: 1,
      })
      await refreshWorkspace({ targetPage: 1 })
      if (latest.items[0]) {
        await openRevision(latest.items[0], { bypassDirtyGuard: true })
      }
      setSaveSuccess(`Duplicated into new active scenario "${newName}" (revision 1).`)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to duplicate scenario.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleArchive() {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      await adapter.archiveScenario(selectedRevision.scenario_id)
      const latest = await adapter.listRevisions({
        scenarioId: selectedRevision.scenario_id,
        status: 'all',
        page: 1,
        pageSize: 1,
      })
      if (latest.items[0]) {
        setSelectedRevision(latest.items[0])
        setActiveScenarioStatus(latest.items[0].scenario_status)
      } else {
        setActiveScenarioStatus('archived')
      }
      await refreshWorkspace()
      setSaveSuccess(`Scenario "${selectedRevision.scenario_name}" archived. Existing revisions remain immutable.`)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to archive scenario.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleAddNote(body: string) {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      await adapter.addNoteToScenario(selectedRevision.scenario_id, body)
      const notes = await adapter.listNotesForScenario(selectedRevision.scenario_id)
      setSelectedNotes(notes)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to save note.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleDeleteNote(noteId: string) {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      await adapter.deleteNote(noteId)
      const notes = await adapter.listNotesForScenario(selectedRevision.scenario_id)
      setSelectedNotes(notes)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to delete note.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleAttachTag(name: string) {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      await adapter.attachTagToScenario(selectedRevision.scenario_id, name)
      const [tags, workspaceTags] = await Promise.all([
        adapter.listScenarioTags(selectedRevision.scenario_id),
        adapter.listAllTags(),
      ])
      setSelectedTags(tags)
      setAllTags(workspaceTags)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to attach tag.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleDetachTag(tagId: string) {
    if (!selectedRevision || inFlightRef.current) return
    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      await adapter.detachTagFromScenario(selectedRevision.scenario_id, tagId)
      const tags = await adapter.listScenarioTags(selectedRevision.scenario_id)
      setSelectedTags(tags)
    } catch (err) {
      setExportStatus({ kind: 'error', text: formatErrorMessage(err, 'Failed to detach tag.') })
    } finally {
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  async function handleExportReport(format: 'json' | 'csv') {
    if (!selectedRevision || !user?.id || inFlightRef.current) return
    const downloadKey = `${selectedRevision.revision_id}:${format}`
    if (!downloadGuardRef.current.acquire(downloadKey)) return

    inFlightRef.current = true
    setDetailBusy(true)
    setExportStatus(null)
    try {
      const doc = buildFinancialReportDocument(selectedRevision, selectedNotes, selectedTags)
      const content =
        format === 'json'
          ? serializeFinancialReportJson(doc)
          : serializeFinancialReportCsv(doc)

      const validity = validateFinancialReportContent(format, content, {
        revisionId: selectedRevision.revision_id,
        currency: selectedRevision.currency,
        savedAtUtc: selectedRevision.created_at,
      })
      if (!validity.ok) {
        setExportStatus({ kind: 'error', text: `Report validation failed: ${validity.reason}` })
        return
      }

      const checksum = await sha256Hex(content)
      const mimeType: 'text/csv' | 'application/json' =
        format === 'csv' ? 'text/csv' : 'application/json'
      const slug = sanitizeFilenameSegment(selectedRevision.scenario_name)
      const filename = sanitizeReportFilename(
        `${slug}-rev-${selectedRevision.revision_number}.${format}`,
        mimeType
      )
      const storagePath = `${user.id}/financial/${selectedRevision.scenario_id}/rev-${selectedRevision.revision_number}-${createIdempotencyKey('rpt')}.${format}`

      const stored = await adapter.storeAndDownloadReport({
        projectId: selectedRevision.project_id,
        scenarioId: selectedRevision.scenario_id,
        storagePath,
        title: `${selectedRevision.scenario_name} (Rev ${selectedRevision.revision_number})`,
        reportType: format === 'csv' ? 'financial_csv' : 'transparency_json',
        mimeType,
        content,
        sha256Hex: checksum,
        idempotencyKey: createIdempotencyKey('rptmeta'),
      })

      // Reuse the already downloaded and SHA-256-verified Blob with a same-origin object URL
      // so JSON and CSV downloads save cleanly without navigating away from the dashboard.
      const delivered = triggerPrivateReportBlobDownload({
        blob: stored.blob,
        filename,
        mimeType: stored.mimeType,
      })

      setExportStatus({
        kind: 'success',
        text: `Verified ${format.toUpperCase()} report "${delivered.filename}" (${delivered.byteSize.toLocaleString()} bytes, SHA-256 ${stored.sha256Hex.slice(0, 12)}…) stored privately and downloaded.`,
      })
    } catch (err) {
      setExportStatus({
        kind: 'error',
        text: formatErrorMessage(err, 'Failed to store or verify the report in private storage.'),
      })
    } finally {
      downloadGuardRef.current.release(downloadKey)
      setDetailBusy(false)
      inFlightRef.current = false
    }
  }

  function toggleCompare(rev: FinancialRevisionRecord) {
    setCompareRevisions((prev) => {
      if (prev.some((item) => item.revision_id === rev.revision_id)) {
        const next = prev.filter((item) => item.revision_id !== rev.revision_id)
        setBaselineRevisionId((curr) =>
          curr === rev.revision_id ? (next[0]?.revision_id ?? null) : curr
        )
        return next
      }
      if (prev.length >= 4) return prev
      const next = [...prev, rev]
      if (prev.length === 0) {
        setBaselineRevisionId(rev.revision_id)
      }
      return next
    })
  }

  function applyFilters() {
    setPage(1)
    setAppliedFilters({ ...draftFilters })
  }

  function resetFilters() {
    setDraftFilters(INITIAL_FILTERS)
    setPage(1)
    setAppliedFilters(INITIAL_FILTERS)
  }

  const totalPages = Math.max(1, Math.ceil(totalRevisions / PAGE_SIZE))
  const isEmptyAccount = !loading && !loadError && projects.length === 0 && totalRevisions === 0

  if (!configured) {
    return (
      <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-6 text-amber-100">
        <h2 className="text-lg font-semibold">Supabase Configuration Required</h2>
        <p className="mt-2 text-sm text-amber-100/90">
          Financial Planning requires an active Supabase project for atomic NPV calculation, immutable revisions,
          row-level security, and private report storage. Missing configuration:{' '}
          <span className="font-mono">{missingConfigKeys.join(', ') || 'VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY'}</span>.
        </p>
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <div className="rounded-2xl border border-white/15 bg-slate-900/75 p-6 text-slate-200">
        <h2 className="text-lg font-semibold text-white">Sign in required</h2>
        <p className="mt-1 text-sm text-slate-400">
          Sign in with your Supabase account to create projects, calculate NPV scenarios, and access saved revisions.
        </p>
      </div>
    )
  }

  return (
    <div className="space-y-5 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-300">
            Trusted Server NPV • Immutable Revisions
          </p>
          <h2 className="mt-1 text-2xl font-semibold text-white">Financial Planning</h2>
          <p className="mt-1 max-w-3xl text-sm text-slate-400">
            Enter explicit currency, cash flows, and discount rates. Calculations execute inside Supabase PostgreSQL
            with exact NUMERIC precision, commit atomically as immutable revisions, and export verified private reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshWorkspace()}
          disabled={loading}
          className="h-9 rounded-lg border border-white/15 bg-white/5 px-3.5 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-50"
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {!isOnline && (
        <div role="alert" className="rounded-xl border border-red-400/50 bg-red-500/15 px-4 py-3 text-sm text-red-100">
          You are offline. Saves and report downloads are disabled until connectivity is restored. Any pending save
          keeps its retry-safe idempotency key so retrying after reconnection will not create duplicates.
        </div>
      )}

      {openingScenario && (
        <div role="status" aria-live="polite" className="rounded-xl border border-blue-400/40 bg-blue-500/10 px-4 py-2.5 text-xs text-blue-100">
          Opening selected scenario…
        </div>
      )}

      {pendingSwitchAction && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 py-3 text-xs text-amber-100"
        >
          <span>
            You have unsaved edits in the scenario editor. Discard them to {pendingSwitchAction.label}?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingSwitchAction(null)}
              className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
            >
              Keep editing
            </button>
            <button
              type="button"
              onClick={() => pendingSwitchAction.run()}
              className="rounded-lg border border-amber-300/60 bg-amber-500/30 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-500/40"
            >
              Discard &amp; open
            </button>
          </div>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-400/45 bg-red-500/15 px-4 py-3 text-sm text-red-100"
        >
          <span>{loadError}</span>
          <div className="flex items-center gap-2">
            {retryOpenScenarioId ? (
              <button
                type="button"
                disabled={openingScenario}
                onClick={() => void fetchAndOpenScenarioById(retryOpenScenarioId)}
                className="rounded-lg border border-red-200/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500/30 disabled:opacity-50"
              >
                Retry opening scenario
              </button>
            ) : (
              <button
                type="button"
                disabled={loading}
                onClick={() => void refreshWorkspace()}
                className="rounded-lg border border-red-200/40 bg-red-500/20 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500/30 disabled:opacity-50"
              >
                Retry
              </button>
            )}
          </div>
        </div>
      )}

      {isEmptyAccount && (
        <div className="rounded-2xl border border-blue-400/30 bg-blue-500/10 p-5 text-sm text-blue-100">
          <p className="font-semibold text-white">Welcome — your workspace is empty.</p>
          <p className="mt-1 text-blue-100/85">
            Create your first project below, then enter a financial planning scenario (or click &ldquo;Load 100 / 110 / 10%
            check&rdquo;) to commit your first immutable server-calculated NPV revision.
          </p>
        </div>
      )}

      <FinancialScenarioForm
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={(projectId) => {
          setSelectedProjectId(projectId)
          clearPendingSaveKey()
        }}
        newProjectName={newProjectName}
        onNewProjectNameChange={(value) => {
          setNewProjectName(value)
          pendingProjectKeyRef.current = null
        }}
        onCreateProject={() => void handleCreateProject()}
        creatingProject={creatingProject}
        onArchiveProject={() => void handleArchiveProject()}
        archivingProject={archivingProject}
        activeScenarioId={activeScenarioId}
        activeScenarioStatus={activeScenarioStatus}
        expectedRevisionNum={expectedRevisionNum}
        viewingHistoricalRevision={viewingHistoricalRevision}
        scenarioName={scenarioName}
        onScenarioNameChange={(value) => {
          setScenarioName(value)
          clearPendingSaveKey()
        }}
        scenarioDescription={scenarioDescription}
        onScenarioDescriptionChange={(value) => {
          setScenarioDescription(value)
          clearPendingSaveKey()
        }}
        changeSummary={changeSummary}
        onChangeSummaryChange={(value) => {
          setChangeSummary(value)
          clearPendingSaveKey()
        }}
        method={method}
        onMethodChange={(nextMethod) => {
          setMethod(nextMethod)
          clearPendingSaveKey()
          resetSaveMessages()
        }}
        simpleFields={simpleFields}
        onSimpleFieldsChange={(next) => {
          setSimpleFields(next)
          clearPendingSaveKey()
        }}
        legacyFields={legacyFields}
        onLegacyFieldsChange={(next) => {
          setLegacyFields(next)
          clearPendingSaveKey()
        }}
        pendingIdempotencyKey={pendingIdempotencyKey}
        saving={saving}
        conflictError={conflictError}
        formError={formError}
        saveSuccess={saveSuccess}
        disabled={!isOnline}
        onSave={(e) => void handleSave(e)}
        onNewScenario={handleStartNewScenario}
        onReloadLatest={() => void handleReloadLatest()}
        onApplyReferenceExample={handleApplyReferenceExample}
      />

      {selectedRevision && (
        <FinancialRevisionDetails
          revision={selectedRevision}
          notes={selectedNotes}
          tags={selectedTags}
          busy={detailBusy || !isOnline}
          onDuplicate={handleDuplicate}
          onArchive={handleArchive}
          onAddNote={handleAddNote}
          onDeleteNote={handleDeleteNote}
          onAttachTag={handleAttachTag}
          onDetachTag={handleDetachTag}
          onExportReport={handleExportReport}
          exportStatus={exportStatus}
        />
      )}

      <FinancialComparePanel
        revisions={compareRevisions}
        baselineRevisionId={baselineRevisionId}
        onSetBaseline={(revId) => setBaselineRevisionId(revId)}
        onRemove={(revisionId) =>
          setCompareRevisions((prev) => {
            const next = prev.filter((item) => item.revision_id !== revisionId)
            setBaselineRevisionId((curr) =>
              curr === revisionId ? (next[0]?.revision_id ?? null) : curr
            )
            return next
          })
        }
        onClear={() => {
          setCompareRevisions([])
          setBaselineRevisionId(null)
        }}
      />

      {/* Filtered paginated revision history */}
      <section
        id="revision-history-section"
        className="space-y-4 rounded-2xl border border-white/10 bg-slate-900/75 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-white">Revision History</h3>
            <p className="text-xs text-slate-400">
              {totalRevisions.toLocaleString()} committed revision{totalRevisions === 1 ? '' : 's'} matching current
              filters. Select up to 4 rows to compare side by side.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href="#compare-revisions-panel"
              className="rounded-lg border border-blue-400/35 bg-blue-500/15 px-3 py-1.5 text-xs font-medium text-blue-100 hover:bg-blue-500/25"
            >
              Compare revisions ({compareRevisions.length}/4)
            </a>
          </div>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          <select
            aria-label="Filter by project"
            value={draftFilters.projectId}
            onChange={(e) => setDraftFilters((prev) => ({ ...prev, projectId: e.target.value }))}
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by method"
            value={draftFilters.method}
            onChange={(e) =>
              setDraftFilters((prev) => ({ ...prev, method: e.target.value as FinancialMethod | 'all' }))
            }
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          >
            <option value="all">All methods</option>
            <option value="simple_annual_npv">Simple Annual NPV</option>
            <option value="legacy_ramp_npv">Legacy Ramp NPV</option>
          </select>

          <select
            aria-label="Filter by status"
            value={draftFilters.status}
            onChange={(e) =>
              setDraftFilters((prev) => ({ ...prev, status: e.target.value as 'active' | 'archived' | 'all' }))
            }
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          >
            <option value="active">Active only</option>
            <option value="archived">Archived only</option>
            <option value="all">Active &amp; archived</option>
          </select>

          <select
            aria-label="Filter by tag"
            value={draftFilters.tagId}
            onChange={(e) => setDraftFilters((prev) => ({ ...prev, tagId: e.target.value }))}
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          >
            <option value="">All tags</option>
            {allTags.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>

          <input
            type="text"
            aria-label="Search scenario or summary"
            value={draftFilters.search}
            onChange={(e) => setDraftFilters((prev) => ({ ...prev, search: e.target.value }))}
            placeholder="Search scenario..."
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white placeholder-slate-500 focus:border-blue-400 focus:outline-none"
          />

          <input
            type="date"
            aria-label="Saved date from (UTC)"
            value={draftFilters.dateFrom}
            onChange={(e) => setDraftFilters((prev) => ({ ...prev, dateFrom: e.target.value }))}
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          />

          <input
            type="date"
            aria-label="Saved date to (UTC)"
            value={draftFilters.dateTo}
            onChange={(e) => setDraftFilters((prev) => ({ ...prev, dateTo: e.target.value }))}
            className="h-9 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white focus:border-blue-400 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={applyFilters}
            disabled={loading}
            className="h-8 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            Apply filters
          </button>
          <button
            type="button"
            onClick={resetFilters}
            disabled={loading}
            className="h-8 rounded-lg border border-white/15 bg-white/5 px-3.5 text-xs text-slate-200 hover:bg-white/10 disabled:opacity-50"
          >
            Reset
          </button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/10 bg-slate-950/50">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="border-b border-white/10 text-[11px] uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Compare</th>
                <th className="px-3 py-2.5">Scenario / Project</th>
                <th className="px-3 py-2.5">Rev</th>
                <th className="px-3 py-2.5">Method</th>
                <th className="px-3 py-2.5">NPV</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Saved (UTC)</th>
                <th className="px-3 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-slate-200">
              {revisions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-xs text-slate-500">
                    {loading ? 'Loading saved revisions...' : 'No saved financial revisions match these filters.'}
                  </td>
                </tr>
              ) : (
                revisions.map((rev) => {
                  const isSelected = selectedRevision?.revision_id === rev.revision_id
                  const isCompared = compareRevisions.some((c) => c.revision_id === rev.revision_id)
                  return (
                    <tr
                      key={rev.revision_id}
                      className={isSelected ? 'bg-blue-500/10' : 'hover:bg-white/5'}
                    >
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Compare ${rev.scenario_name} revision ${rev.revision_number}`}
                          checked={isCompared}
                          disabled={!isCompared && compareRevisions.length >= 4}
                          onChange={() => toggleCompare(rev)}
                          className="h-4 w-4 accent-blue-500"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-white">{rev.scenario_name}</div>
                        <div className="text-[11px] text-slate-400">{rev.project_name}</div>
                      </td>
                      <td className="px-3 py-2.5 font-mono">v{rev.revision_number}</td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                        {rev.method === 'simple_annual_npv' ? 'simple' : 'legacy'}@{rev.method_version}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-white">
                        {formatCurrencyAmount(rev.outputs.npv, rev.outputs.currency)}
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={
                            rev.scenario_status === 'active'
                              ? 'text-emerald-300'
                              : 'text-amber-300'
                          }
                        >
                          {rev.scenario_status}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-[11px] text-slate-400">
                        {rev.created_at}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void openRevision(rev)}
                          className="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10"
                        >
                          {isSelected ? 'Opened' : 'Open'}
                        </button>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={loading || page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-slate-200 hover:bg-white/10 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={loading || page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-1 text-slate-200 hover:bg-white/10 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
