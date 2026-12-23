import CountUp from 'react-countup'
import { useSocketLiveStats } from '@/services/socket'
import { useAppStore } from '@/store'

export function LiveMetricsHeader() {
  const totalAnalysed = useAppStore((s) => s.totalAnalysed)
  const passRate = useAppStore((s) => s.passRate)
  const yearsSaved = useAppStore((s) => s.yearsSaved)
  const status = useSocketLiveStats()

  return (
    <header className="card-p flex flex-wrap gap-6 items-center justify-between">
      <div className="text-sm text-ink-secondary">
        Program Metrics ({status === 'connected' ? 'Live stream' : 'Stream offline'})
      </div>
      <div className="flex flex-wrap gap-6 text-sm">
        <span className="font-mono">
          {totalAnalysed !== null ? <CountUp end={totalAnalysed} duration={0.8} /> : '—'} compounds analysed
        </span>
        <span className="font-mono">
          {passRate !== null ? <CountUp end={passRate} duration={0.8} decimals={1} /> : '—'}% pass rate
        </span>
        <span className="font-mono">
          {yearsSaved !== null ? <CountUp end={yearsSaved} duration={0.8} decimals={1} /> : '—'} yrs saved vs traditional
        </span>
      </div>
    </header>
  )
}
