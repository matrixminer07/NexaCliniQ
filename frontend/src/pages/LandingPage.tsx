import { FormEvent, useEffect, useMemo, useRef, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import Particles, { initParticlesEngine } from '@tsparticles/react'
import { loadSlim } from '@tsparticles/slim'
import { Link } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { api, type AnalysisResponse, type StrategyFeedOption } from '@/services/api'

type StrategyFilter = 'all' | 'ai-first' | 'hybrid' | 'traditional'

const fadeInUp = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0 },
}

const workflowSteps = [
  {
    number: '01',
    title: 'Create a project',
    description:
      'Open Financial Planning and create a project with New project to keep cash-flow scenarios grouped by R&D program.',
  },
  {
    number: '02',
    title: 'Enter assumptions',
    description:
      'Choose a currency, enter the initial outlay, discount rate, and period cash flows, then click Calculate & save scenario.',
  },
  {
    number: '03',
    title: 'Save every revision',
    description:
      'Each update appends a new immutable revision (v1, v2, ...) so earlier assumptions stay intact and can be reopened from Saved Scenarios.',
  },
  {
    number: '04',
    title: 'Compare and export',
    description:
      'Compare up to four financial revisions side by side, log project risks or milestones, and download verified CSV or JSON reports.',
  },
]

const workedExampleRows = [
  {
    revision: 'Baseline (v1)',
    initialOutlay: '$100.00',
    discountRate: '10%',
    yearOneInflow: '$110.00',
    npv: '$0.00',
  },
  {
    revision: 'Revised inflow (v2)',
    initialOutlay: '$100.00',
    discountRate: '10%',
    yearOneInflow: '$121.00',
    npv: '$10.00',
  },
]

const workspaceTools = [
  {
    name: 'Financial Planning',
    category: 'Core workflow',
    description:
      'Create projects, enter Simple Annual or Legacy Ramp assumptions across multiple currencies, run database-backed NPV calculations, compare up to four financial revisions side by side, and export CSV or JSON reports.',
  },
  {
    name: 'Saved Scenarios',
    category: 'Scenario records',
    description:
      'Review the latest active revision for each financial scenario, reopen any scenario directly in Financial Planning, or archive finished work.',
  },
  {
    name: 'Risk Register',
    category: 'Program tracking',
    description:
      'Record clinical, regulatory, or operational risks with probability, impact, computed score, severity, status, target quarter, and mitigation notes.',
  },
  {
    name: 'Roadmap',
    category: 'Milestone planning',
    description:
      'Organize five-year milestones by year, quarter, phase, budget, status, and exit criteria, with year filtering and full edit history in your workspace.',
  },
  {
    name: 'Compare',
    category: 'User-entered profiles',
    description:
      'Enter and save Compound A and Compound B property profiles (toxicity, bioavailability, solubility, binding affinity, molecular weight) for side-by-side visual review. Separate from financial revision comparison and does not run ML predictions.',
  },
  {
    name: 'History & Reports',
    category: 'Audit trail & exports',
    description:
      'Inspect every immutable financial scenario revision and download private CSV or JSON reports backed by SHA-256 integrity verification.',
  },
]

const faqItems = [
  {
    question: 'What inputs are used to calculate NPV?',
    answer:
      'Simple Annual NPV takes an initial outlay, an annual discount rate, a currency, and one or more annual cash flows. Legacy Ramp NPV takes capex, peak revenue, probability of success, discount rate, and horizon years. Authoritative calculations run in the workspace database using fixed-precision decimal arithmetic and currency-specific rounding.',
  },
  {
    question: 'How is revision history preserved?',
    answer:
      'Saving edits to an existing financial scenario appends a new immutable revision (v1, v2, ...) instead of overwriting earlier numbers. You can inspect prior revisions in History & Reports or reopen the active scenario from Saved Scenarios.',
  },
  {
    question: 'How do private CSV and JSON report exports work?',
    answer:
      'Exports generated in Financial Planning are uploaded to private, account-scoped storage with a SHA-256 checksum and downloaded directly to your browser from Financial Planning or History & Reports. CSV files neutralize leading spreadsheet formula characters.',
  },
  {
    question: 'What are the workspace tabs labeled (Ref)?',
    answer:
      'Tabs labeled (Ref) contain static illustrative planning templates kept strictly separate from your saved projects, Workspace Summary counts, and private reports. Predictive ML scoring in the Predict tab is intentionally disabled until an independently validated service is connected.',
  },
  {
    question: 'What are the limits of NexaCliniQ?',
    answer:
      'NexaCliniQ is a personal portfolio application built to structure pharmaceutical R&D financial planning workflows. It supports planning and record-keeping only and provides no clinical, medical, investment, financial, or regulatory advice.',
  },
]

const strategyFilters: { id: StrategyFilter; label: string }[] = [
  { id: 'all', label: 'All options' },
  { id: 'ai-first', label: 'AI-first' },
  { id: 'hybrid', label: 'Hybrid' },
  { id: 'traditional', label: 'Traditional' },
]

const strategyTypeLabel: Record<Exclude<StrategyFilter, 'all'>, string> = {
  'ai-first': 'AI-first',
  hybrid: 'Hybrid',
  traditional: 'Traditional',
}

function inferStrategyType(option: StrategyFeedOption): Exclude<StrategyFilter, 'all'> {
  const text = `${option.name} ${option.focus} ${option.summary}`.toLowerCase()
  if (text.includes('hybrid')) return 'hybrid'
  if (text.includes('traditional') || text.includes('legacy')) return 'traditional'
  return 'ai-first'
}

const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00c2ff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0a0f1e]'

export function LandingPage() {
  const { loading: authLoading } = useAuth()
  const hasOptionalService = Boolean(api.config.nodeApiBaseUrl)
  const [showNavbarBorder, setShowNavbarBorder] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [particlesReady, setParticlesReady] = useState(false)
  const [strategies, setStrategies] = useState<StrategyFeedOption[]>([])
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null)
  const [optionalFeedLoading, setOptionalFeedLoading] = useState(false)
  const [optionalFeedUnavailable, setOptionalFeedUnavailable] = useState(false)
  const [strategyFilter, setStrategyFilter] = useState<StrategyFilter>('all')
  const [contactStatus, setContactStatus] = useState<string>('')
  const [contactSubmitting, setContactSubmitting] = useState(false)
  const heroVideoRef = useRef<HTMLVideoElement | null>(null)
  const prefersReducedMotion = Boolean(useReducedMotion())

  const navLinks = useMemo(() => {
    const base = [
      { href: '#how-it-works', label: 'How it works' },
      { href: '#example', label: 'Example' },
      { href: '#workspace', label: 'Workspace' },
      { href: '#faq', label: 'FAQ' },
    ]
    if (hasOptionalService) {
      base.push({ href: '#newsletter', label: 'Updates' })
    }
    return base
  }, [hasOptionalService])

  useEffect(() => {
    const video = heroVideoRef.current
    if (!video) return
    if (prefersReducedMotion) {
      video.pause()
      return
    }
    const playPromise = video.play()
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Autoplay may be blocked by browser policy until user interaction.
      })
    }
  }, [prefersReducedMotion])

  useEffect(() => {
    const onScroll = () => setShowNavbarBorder(window.scrollY > 14)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    let mounted = true
    initParticlesEngine(async (engine) => {
      await loadSlim(engine)
    }).then(() => {
      if (mounted) setParticlesReady(true)
    })
    return () => {
      mounted = false
    }
  }, [])

  useEffect(() => {
    if (!hasOptionalService) {
      setStrategies([])
      setAnalysis(null)
      setOptionalFeedLoading(false)
      setOptionalFeedUnavailable(false)
      return
    }
    if (authLoading) {
      return
    }

    let active = true
    setOptionalFeedLoading(true)
    setOptionalFeedUnavailable(false)

    Promise.allSettled([
      api.strategiesFeed(),
      api.analysisFeed({ mode: 'ai-vs-traditional' }),
    ]).then(([strategiesResult, analysisResult]) => {
      if (!active) return

      const hasStrategies = strategiesResult.status === 'fulfilled'
      const hasAnalysis = analysisResult.status === 'fulfilled'

      setStrategies(hasStrategies ? strategiesResult.value.options : [])
      setAnalysis(hasAnalysis ? analysisResult.value : null)
      setOptionalFeedUnavailable(!hasStrategies || !hasAnalysis)
      setOptionalFeedLoading(false)
    })

    return () => {
      active = false
      api.cancel('landing:strategies')
      api.cancel('landing:analysis')
    }
  }, [hasOptionalService, authLoading])

  const particleOptions = useMemo(
    () => ({
      background: { color: { value: 'transparent' } },
      fpsLimit: 60,
      particles: {
        color: { value: '#00c2ff' },
        links: { color: '#1a6bb5', distance: 110, enable: true, opacity: 0.18, width: 1 },
        move: { enable: !prefersReducedMotion, speed: 0.9, outModes: { default: 'out' as const } },
        number: { value: 40, density: { enable: true } },
        opacity: { value: 0.25 },
        size: { value: { min: 1, max: 3 } },
      },
      detectRetina: true,
    }),
    [prefersReducedMotion]
  )

  const filteredStrategies = useMemo(() => {
    if (strategyFilter === 'all') return strategies
    return strategies.filter((option) => inferStrategyType(option) === strategyFilter)
  }, [strategies, strategyFilter])

  async function onContactSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (contactSubmitting || !hasOptionalService) return
    const formEl = event.currentTarget
    const form = new FormData(formEl)
    const email = String(form.get('email') || '').trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setContactStatus('Enter a valid email address.')
      return
    }
    const payload = {
      name: 'Newsletter Subscriber',
      email,
      company: 'NexaCliniQ Updates',
      message: 'Please add me to NexaCliniQ updates.',
      requestType: 'newsletter' as const,
    }

    setContactSubmitting(true)
    setContactStatus('')
    try {
      const res = await api.submitContact(payload)
      if (res.emailDelivery === 'provider_accepted' || res.providerAccepted) {
        setContactStatus('Request stored and accepted by the email provider for confirmation delivery.')
      } else if (res.emailDelivery === 'skipped_unconfigured' || res.emailStatus === 'skipped') {
        setContactStatus('Request stored. Confirmation email was skipped because no email provider is configured.')
      } else if (res.emailDelivery === 'provider_rejected' || res.emailDelivery === 'failed' || res.emailStatus === 'failed') {
        setContactStatus('Request stored, but confirmation email delivery was not accepted by an email provider.')
      } else {
        setContactStatus('Request stored.')
      }
      formEl.reset()
    } catch {
      setContactStatus('Unable to submit right now. Please try again later.')
    } finally {
      setContactSubmitting(false)
    }
  }

  return (
    <div className="pharma-landing bg-[#0a0f1e] text-white font-body overflow-x-clip">
      <header
        className={`fixed top-0 z-50 w-full backdrop-blur-md bg-[rgba(10,15,30,0.72)] transition-all ${
          showNavbarBorder ? 'border-b border-[rgba(255,255,255,0.1)]' : 'border-b border-transparent'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center shrink-0">
            <a href="#hero" className={`inline-flex items-center rounded-md ${FOCUS_RING}`} aria-label="NexaCliniQ Home">
              <img
                src="/logo.png"
                alt="NexaCliniQ"
                className="h-10 sm:h-12 w-auto object-contain"
              />
            </a>
          </div>
          <div className="ml-auto flex items-center gap-3 sm:gap-6">
            <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm text-[#b7cde2] whitespace-nowrap">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  className={`rounded-md px-1 py-0.5 hover:text-white transition-colors ${FOCUS_RING}`}
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-expanded={mobileMenuOpen}
              aria-controls="landing-mobile-nav"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className={`md:hidden rounded-full border border-[rgba(255,255,255,0.18)] bg-[rgba(255,255,255,0.06)] px-3.5 py-2 text-xs font-medium text-[#d6e5f3] hover:text-white transition-colors ${FOCUS_RING}`}
            >
              {mobileMenuOpen ? 'Close' : 'Menu'}
            </button>
            <Link
              to="/login"
              className={`rounded-full bg-[#1a6bb5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#00c2ff] hover:text-[#0a0f1e] transition-all shrink-0 ${FOCUS_RING}`}
            >
              Login
            </Link>
          </div>
        </div>
        {mobileMenuOpen && (
          <nav
            id="landing-mobile-nav"
            aria-label="Mobile navigation"
            className="md:hidden border-t border-[rgba(255,255,255,0.1)] bg-[#0a0f1e]/95 px-6 py-4"
          >
            <div className="flex flex-col gap-3 text-sm text-[#c8daea]">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`rounded-md py-1.5 hover:text-white transition-colors ${FOCUS_RING}`}
                >
                  {link.label}
                </a>
              ))}
            </div>
          </nav>
        )}
      </header>

      <main>
        <section id="hero" className="relative min-h-screen flex items-center justify-center overflow-hidden px-6 pt-24 pb-20">
          <video
            ref={heroVideoRef}
            className="absolute inset-0 h-full w-full object-cover object-center"
            autoPlay={!prefersReducedMotion}
            loop
            muted
            playsInline
            preload="auto"
            aria-hidden="true"
            disablePictureInPicture
          >
            <source src="/videos/intro-hero-landscape-v2.mp4" type="video/mp4" />
          </video>
          <div className="absolute inset-0 bg-[radial-gradient(circle_at_12%_16%,rgba(0,194,255,0.14),transparent_38%),radial-gradient(circle_at_88%_20%,rgba(26,107,181,0.20),transparent_42%),linear-gradient(145deg,rgba(10,15,30,0.78)_0%,rgba(11,30,61,0.84)_100%)]" />
          {particlesReady && <Particles id="pn-particles" className="absolute inset-0" options={particleOptions} />}
          <motion.div
            variants={fadeInUp}
            initial={prefersReducedMotion ? 'visible' : 'hidden'}
            animate="visible"
            transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.8, ease: 'easeOut' }}
            className="relative z-10 text-center max-w-4xl"
          >
            <p className="uppercase tracking-[0.28em] text-xs text-[#b7cde2] mb-6">NexaCliniQ</p>
            <h1 className="font-display text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold leading-[1.24] md:leading-[1.16] max-w-4xl mx-auto">
              <span className="block">Plan your next</span>
              <span className="block">R&amp;D investment</span>
            </h1>
            <p className="mt-6 max-w-2xl mx-auto text-lg sm:text-xl text-[#c8daea] leading-relaxed">
              Compare cash-flow scenarios, track project risks and keep a record of every revision.
            </p>
            <div className="mt-10 flex flex-wrap justify-center gap-4">
              <Link
                to="/login"
                className={`rounded-full bg-[#1a6bb5] px-7 py-3 font-semibold text-white hover:bg-[#00c2ff] hover:text-[#0a0f1e] transition-colors ${FOCUS_RING}`}
              >
                Open workspace
              </Link>
              <a
                href="#how-it-works"
                className={`rounded-full border border-[rgba(255,255,255,0.24)] bg-[rgba(10,15,30,0.48)] px-7 py-3 font-semibold text-white hover:border-[#00c2ff] hover:text-[#9ddff6] transition-colors ${FOCUS_RING}`}
              >
                See how it works
              </a>
            </div>
          </motion.div>
          <a
            href="#how-it-works"
            className={`absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full p-1 text-[#b7cde2] hover:text-white transition-colors ${FOCUS_RING} ${
              prefersReducedMotion ? '' : 'animate-bounce'
            }`}
            aria-label="Scroll to how it works"
          >
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 9L12 15L18 9" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </a>
        </section>

        <section
          id="how-it-works"
          className="scroll-mt-24 bg-[#07152d] border-y border-[rgba(255,255,255,0.08)] py-20 sm:py-24"
        >
          <div className="max-w-6xl mx-auto px-6">
            <div className="max-w-2xl">
              <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">Workflow</p>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl md:text-5xl">How it works</h2>
              <p className="mt-4 text-[#b7cde2] leading-relaxed">
                Move from initial project cash flows to auditable revisions and private exports in one workspace.
              </p>
            </div>
            <ol className="mt-12 grid gap-x-10 gap-y-8 md:grid-cols-2 lg:grid-cols-4">
              {workflowSteps.map((step) => (
                <li
                  key={step.number}
                  className="border-t border-[rgba(0,194,255,0.28)] pt-5"
                >
                  <span className="font-mono text-xs tracking-[0.2em] text-[#00c2ff]">{step.number}</span>
                  <h3 className="mt-3 font-display text-xl text-white">{step.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#b7cde2]">{step.description}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="example" className="scroll-mt-24 max-w-6xl mx-auto px-6 py-20 sm:py-24">
          <div className="grid lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-5 min-w-0">
              <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">Illustrative example · USD</p>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl">See how a revision changes NPV</h2>
              <p className="mt-4 text-[#b7cde2] leading-relaxed">
                Start with a $100 initial outlay and a 10% annual discount rate. A $110 inflow at the end of year one
                produces $0.00 NPV; changing only that inflow to $121 produces $10.00 NPV.
              </p>
              <p className="mt-4 text-sm leading-relaxed text-[#d6e5f3]">
                Increasing the year-one inflow by $11 raises NPV by exactly $10.00 because discounting $11 at 10%
                divides it by 1.10.
              </p>
              <p className="mt-5 text-xs text-[#9cb6cf]">
                Illustrative example only — kept separate from your private account data and saved workspace revisions.
              </p>
            </div>

            <div className="lg:col-span-7 min-w-0 pn-glass rounded-2xl p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[rgba(255,255,255,0.08)]">
                <span className="text-sm font-semibold text-white">Simple Annual NPV Comparison</span>
                <span className="rounded-full border border-[rgba(0,194,255,0.35)] bg-[rgba(0,194,255,0.1)] px-3 py-1 text-xs font-medium text-[#9ddff6]">
                  Illustrative example · USD
                </span>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[460px] text-left text-sm tabular-nums">
                  <thead>
                    <tr className="border-b border-[rgba(255,255,255,0.08)] text-xs uppercase tracking-[0.14em] text-[#9cb6cf]">
                      <th scope="col" className="py-3 pr-4 font-medium">Scenario</th>
                      <th scope="col" className="py-3 px-3 font-medium text-right">Initial outlay</th>
                      <th scope="col" className="py-3 px-3 font-medium text-right">Discount rate</th>
                      <th scope="col" className="py-3 px-3 font-medium text-right">Year 1 inflow</th>
                      <th scope="col" className="py-3 pl-3 font-medium text-right">NPV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workedExampleRows.map((row) => (
                      <tr key={row.revision} className="border-b last:border-b-0 border-[rgba(255,255,255,0.08)]">
                        <th scope="row" className="py-4 pr-4 font-medium text-white whitespace-nowrap">
                          {row.revision}
                        </th>
                        <td className="py-4 px-3 text-right text-[#c8daea]">{row.initialOutlay}</td>
                        <td className="py-4 px-3 text-right text-[#c8daea]">{row.discountRate}</td>
                        <td className="py-4 px-3 text-right text-[#c8daea]">{row.yearOneInflow}</td>
                        <td className="py-4 pl-3 text-right font-mono font-semibold text-[#00c2ff]">{row.npv}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>

        <section
          id="workspace"
          className="scroll-mt-24 bg-[#0b1e3d] border-y border-[rgba(255,255,255,0.08)] py-20 sm:py-24"
        >
          <div className="max-w-6xl mx-auto px-6">
            <div className="max-w-2xl">
              <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">Implemented modules</p>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl md:text-5xl">Workspace tools</h2>
              <p className="mt-4 text-[#b7cde2] leading-relaxed">
                Every signed-in account includes private, database-backed tools for financial modeling, revision history,
                risk tracking, milestone planning, and user-entered profile comparison.
              </p>
            </div>

            <div className="mt-12 grid gap-x-10 gap-y-8 md:grid-cols-2">
              {workspaceTools.map((tool) => (
                <div
                  key={tool.name}
                  className="border-t border-[rgba(255,255,255,0.12)] pt-5"
                >
                  <div className="flex items-baseline justify-between gap-4">
                    <h3 className="font-display text-2xl text-white">{tool.name}</h3>
                    <span className="text-xs uppercase tracking-[0.16em] text-[#9cb6cf] shrink-0">
                      {tool.category}
                    </span>
                  </div>
                  <p className="mt-3 text-sm leading-relaxed text-[#b7cde2]">{tool.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {hasOptionalService && (
          <section id="reference-feed" className="scroll-mt-24 max-w-6xl mx-auto px-6 py-20">
            <div className="flex flex-wrap items-end justify-between gap-6">
              <div className="max-w-2xl">
                <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">Optional reference service</p>
                <h2 className="mt-3 font-display text-3xl sm:text-4xl">Reference strategy overview</h2>
                <p className="mt-3 text-sm text-[#b7cde2] leading-relaxed">
                  Static reference comparisons served when an optional companion service is configured. Kept separate
                  from your private workspace scenarios.
                </p>
              </div>
              {strategies.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {strategyFilters.map((filter) => (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setStrategyFilter(filter.id)}
                      className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${FOCUS_RING} ${
                        strategyFilter === filter.id
                          ? 'bg-[#00c2ff] text-[#0a0f1e]'
                          : 'border border-[rgba(255,255,255,0.16)] bg-[rgba(255,255,255,0.04)] text-[#c8daea] hover:border-[rgba(0,194,255,0.45)] hover:text-white'
                      }`}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {optionalFeedLoading && (
              <div className="mt-8 grid md:grid-cols-3 gap-5" aria-busy="true">
                {Array.from({ length: 3 }).map((_, index) => (
                  <div key={`feed-skeleton-${index}`} className="pn-glass rounded-2xl p-6 animate-pulse">
                    <div className="h-5 w-2/3 rounded bg-[rgba(255,255,255,0.1)]" />
                    <div className="mt-3 h-3 w-full rounded bg-[rgba(255,255,255,0.08)]" />
                    <div className="mt-2 h-3 w-4/5 rounded bg-[rgba(255,255,255,0.08)]" />
                  </div>
                ))}
              </div>
            )}

            {!optionalFeedLoading && optionalFeedUnavailable && strategies.length === 0 && !analysis && (
              <div
                role="status"
                className="mt-8 rounded-2xl border border-[rgba(255,255,255,0.12)] bg-[rgba(255,255,255,0.03)] p-5 text-sm text-[#c8daea]"
              >
                Optional reference content is temporarily unavailable. You can still sign in to use the planning workspace.
              </div>
            )}

            {!optionalFeedLoading && filteredStrategies.length > 0 && (
              <div className="mt-8 grid md:grid-cols-3 gap-5">
                {filteredStrategies.map((option) => (
                  <article key={option.id} className="pn-glass rounded-2xl p-6">
                    <p className="text-[11px] uppercase tracking-[0.2em] text-[#00c2ff]">
                      {strategyTypeLabel[inferStrategyType(option)]}
                    </p>
                    <h3 className="mt-2 font-display text-xl text-white">{option.name}</h3>
                    <p className="mt-3 text-sm text-[#b7cde2] leading-relaxed">{option.summary}</p>
                    <p className="mt-4 text-xs uppercase tracking-[0.16em] text-[#9cb6cf]">{option.timeline}</p>
                    <p className="mt-1 text-sm text-[#c8daea]">{option.focus}</p>
                  </article>
                ))}
              </div>
            )}

            {!optionalFeedLoading && analysis && (
              <div className="mt-6 rounded-2xl border border-[rgba(255,255,255,0.1)] bg-[rgba(255,255,255,0.03)] p-6">
                <p className="text-xs uppercase tracking-[0.18em] text-[#9cb6cf]">Reference comparison note</p>
                <h3 className="mt-2 font-display text-xl text-[#00c2ff]">{analysis.betterOption}</h3>
                <p className="mt-2 text-sm text-[#b7cde2] leading-relaxed">{analysis.rationale}</p>
                <p className="mt-2 text-xs text-[#9cb6cf]">{analysis.riskNote}</p>
              </div>
            )}
          </section>
        )}

        <section id="faq" className="scroll-mt-24 max-w-4xl mx-auto px-6 py-20 sm:py-24">
          <p className="text-xs uppercase tracking-[0.22em] text-[#00c2ff]">Questions</p>
          <h2 className="mt-3 font-display text-3xl sm:text-4xl md:text-5xl">FAQ</h2>
          <div className="mt-8 space-y-3">
            {faqItems.map((item) => (
              <details key={item.question} className="pn-glass rounded-2xl p-5 group">
                <summary className={`cursor-pointer font-semibold text-white rounded-md ${FOCUS_RING}`}>
                  {item.question}
                </summary>
                <p className="mt-3 text-sm leading-relaxed text-[#b7cde2]">{item.answer}</p>
              </details>
            ))}
          </div>
        </section>

        {hasOptionalService && (
          <section id="newsletter" className="scroll-mt-24 bg-[#07152d] border-y border-[rgba(255,255,255,0.08)] py-16">
            <div className="max-w-2xl mx-auto px-6 text-center">
              <h2 className="font-display text-3xl sm:text-4xl">Project updates</h2>
              <p className="mt-3 text-sm text-[#b7cde2]">
                Leave your email to record an updates request. Confirmation emails are sent only when an email provider
                is configured on the connected service.
              </p>
              <form onSubmit={onContactSubmit} className="mt-7 flex flex-col sm:flex-row gap-3 max-w-xl mx-auto" noValidate>
                <label htmlFor="landing-newsletter-email" className="sr-only">
                  Email address
                </label>
                <input
                  id="landing-newsletter-email"
                  name="email"
                  type="email"
                  placeholder="Email address"
                  className="pn-input flex-1"
                  required
                />
                <button
                  type="submit"
                  disabled={contactSubmitting}
                  aria-busy={contactSubmitting}
                  className={`rounded-full bg-[#1a6bb5] py-3 px-8 font-semibold text-white hover:bg-[#00c2ff] hover:text-[#0a0f1e] transition-colors disabled:opacity-60 ${FOCUS_RING}`}
                >
                  {contactSubmitting ? 'Submitting...' : 'Subscribe'}
                </button>
              </form>
              {contactStatus && (
                <p role="status" aria-live="polite" className="mt-4 text-sm text-[#9ddff6]">
                  {contactStatus}
                </p>
              )}
            </div>
          </section>
        )}

        <section className="border-t border-[rgba(255,255,255,0.08)] bg-[#07152d] py-16">
          <div className="max-w-4xl mx-auto px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
            <div>
              <h2 className="font-display text-2xl sm:text-3xl text-white">Ready to model your next scenario?</h2>
              <p className="mt-2 text-sm text-[#b7cde2]">
                Sign in to create projects, compare revisions, and export private CSV or JSON reports.
              </p>
            </div>
            <Link
              to="/login"
              className={`rounded-full bg-[#1a6bb5] px-7 py-3 text-sm font-semibold text-white hover:bg-[#00c2ff] hover:text-[#0a0f1e] transition-colors shrink-0 ${FOCUS_RING}`}
            >
              Open workspace
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-[rgba(255,255,255,0.08)] bg-[#0a0f1e]">
        <div className="max-w-6xl mx-auto px-6 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 text-sm text-[#9cb6cf]">
          <div>
            <p className="font-display text-base text-white">NexaCliniQ</p>
            <p className="mt-1 text-xs text-[#9cb6cf]">
              Personal portfolio project for pharmaceutical R&amp;D financial planning.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="#hero" className={`rounded-md hover:text-white transition-colors ${FOCUS_RING}`}>
              Top
            </a>
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className={`rounded-md hover:text-white transition-colors ${FOCUS_RING}`}
              >
                {link.label}
              </a>
            ))}
            <Link to="/login" className={`rounded-md hover:text-white transition-colors ${FOCUS_RING}`}>
              Login
            </Link>
          </nav>
          <p className="text-xs text-[#9cb6cf]">
            Built by{' '}
            <a
              href="https://spandanroy.dev"
              target="_blank"
              rel="noopener noreferrer"
              className={`text-[#d6e5f3] underline decoration-[rgba(0,194,255,0.5)] underline-offset-4 hover:text-[#00c2ff] transition-colors rounded-sm ${FOCUS_RING}`}
            >
              Spandan Roy
            </a>
          </p>
        </div>
      </footer>
    </div>
  )
}
