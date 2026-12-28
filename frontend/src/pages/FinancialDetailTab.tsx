import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Card, Row, Col, Spin, Empty, Table, Statistic } from 'antd'
import { DollarOutlined, LineChartOutlined, CalendarOutlined } from '@ant-design/icons'
import { api } from '@/services/api'
import {
  AdapterError,
  createInitialLoadState,
  isUnauthorizedError,
  type FinancialDetail,
  type LoadState,
} from '@/adapters'
import { DataStateBanner } from '@/components/DataStateBanner'
import { formatMillions } from '@/utils/numberFormat'

export const FinancialDetailTab: React.FC = () => {
  const navigate = useNavigate()
  const [state, setState] = useState<LoadState<Record<string, FinancialDetail>>>(() =>
    createInitialLoadState<Record<string, FinancialDetail>>()
  )
  const [selectedOption, setSelectedOption] = useState<string | null>(null)
  const latestRef = useRef<{ data: Record<string, FinancialDetail>; updatedAt: number } | null>(null)

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }))
    try {
      const response = await api.financialDetail()
      const byOption = response.by_option
      const optionKeys = Object.keys(byOption)
      const now = Date.now()
      latestRef.current = { data: byOption, updatedAt: now }
      setSelectedOption((prev) => (prev && byOption[prev] ? prev : optionKeys[0] ?? null))
      setState({
        status: optionKeys.length === 0 ? 'empty' : 'success',
        data: byOption,
        error: null,
        lastUpdatedAt: now,
      })
    } catch (error) {
      const adapterError =
        error instanceof AdapterError
          ? error
          : new AdapterError({ kind: 'network', message: 'Unable to load financial detail analysis.' })
      if (adapterError.kind === 'aborted') return
      if (isUnauthorizedError(adapterError)) {
        setState({ status: 'unauthorized', data: null, error: adapterError, lastUpdatedAt: null })
        return
      }
      if (latestRef.current) {
        setState({
          status: 'stale',
          data: latestRef.current.data,
          error: adapterError,
          lastUpdatedAt: latestRef.current.updatedAt,
        })
        return
      }
      setState({ status: 'error', data: null, error: adapterError, lastUpdatedAt: null })
    }
  }, [])

  useEffect(() => {
    void load()
    return () => {
      api.cancel('strategy:financial-detail')
    }
  }, [load])

  if (state.status === 'loading' && !state.data) {
    return <Spin size="large" style={{ display: 'flex', justifyContent: 'center', marginTop: '50px' }} />
  }

  const data = state.data
  const optionEntries = data ? Object.entries(data) : []
  const selected = data && selectedOption ? data[selectedOption] : null

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">
        Example company financial template — kept separate from your persisted, server-calculated NPV scenarios in <strong>Financial Planning</strong>.
      </div>
      <DataStateBanner
        status={state.status}
        error={state.error}
        lastUpdatedAt={state.lastUpdatedAt}
        emptyTitle="No financial strategy options available"
        emptyMessage="The backend returned zero financial detail options."
        onRetry={() => void load()}
        onSignIn={() => navigate('/login', { replace: true })}
      />

      {!selected ? (
        state.status === 'success' || state.status === 'empty' ? <Empty /> : null
      ) : (
        <>
          <Card
            title={<h2>Financial Detail Analysis (Reference)</h2>}
            extra={
              <button type="button" className="btn-ghost" onClick={() => void load()} disabled={state.status === 'loading'}>
                Refresh
              </button>
            }
          >
            <div className="space-y-4">
              <div>
                <h3 style={{ marginBottom: '10px' }}>Select Strategy Option</h3>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  {optionEntries.map(([key, detail]) => (
                    <button
                      key={key}
                      type="button"
                      className={`px-4 py-2 rounded cursor-pointer transition ${
                        selectedOption === key
                          ? 'bg-blue-500 text-white'
                          : 'bg-gray-200 text-slate-900 hover:bg-gray-300'
                      }`}
                      onClick={() => setSelectedOption(key)}
                    >
                      {detail.option_name} ({formatMillions(detail.total_capex_musd, 0)}, {detail.financial_outcomes_5yr.irr_pct.toFixed(1)}% IRR)
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          <Card title="5-Year Financial Outcomes">
            <Row gutter={[16, 16]}>
              <Col xs={12} sm={8}>
                <Statistic
                  title="NPV @ 10% Discount"
                  value={selected.financial_outcomes_5yr.npv_at_10pct_discount_musd}
                  suffix="M"
                  valueStyle={{ color: '#52c41a' }}
                />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic
                  title="IRR"
                  value={selected.financial_outcomes_5yr.irr_pct.toFixed(1)}
                  suffix="%"
                  valueStyle={{ color: '#1890ff' }}
                />
              </Col>
              <Col xs={12} sm={8}>
                <Statistic
                  title="Payback Year"
                  value={selected.financial_outcomes_5yr.payback_year.toFixed(1)}
                  prefix="~Yr "
                  valueStyle={{ color: '#faad14' }}
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic title="Total Capex" value={selected.total_capex_musd} suffix="M" />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="Cumulative Revenue (5yr)"
                  value={selected.financial_outcomes_5yr.cumulative_revenue_musd.toFixed(1)}
                  suffix="M"
                />
              </Col>
              <Col xs={12} sm={6}>
                <Statistic
                  title="Cumulative Opex (5yr)"
                  value={selected.financial_outcomes_5yr.cumulative_opex_musd.toFixed(1)}
                  suffix="M"
                />
              </Col>
            </Row>
          </Card>

          <Card title={<><DollarOutlined /> Capex Breakdown by Category</>} size="small">
            <Table
              columns={[
                { title: 'Category', dataIndex: 'category', key: 'category' },
                { title: 'Y1', dataIndex: 'y1', key: 'y1', render: (val: number) => formatMillions(val) },
                { title: 'Y2', dataIndex: 'y2', key: 'y2', render: (val: number) => formatMillions(val) },
                { title: 'Y3', dataIndex: 'y3', key: 'y3', render: (val: number) => formatMillions(val) },
                { title: 'Y4', dataIndex: 'y4', key: 'y4', render: (val: number) => formatMillions(val) },
                { title: 'Total', dataIndex: 'total', key: 'total', render: (val: number) => <strong>{formatMillions(val)}</strong> },
              ]}
              dataSource={Object.entries(selected.capex_breakdown).map(([cat, details]) => ({
                key: cat,
                category: cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                y1: details.year_1 ?? 0,
                y2: details.year_2 ?? 0,
                y3: details.year_3 ?? 0,
                y4: details.year_4 ?? 0,
                total: details.category_total ?? 0,
              }))}
              pagination={false}
              size="small"
            />
          </Card>

          <Card title={<><LineChartOutlined /> Operating Costs by Function (First 5 Years)</>} size="small">
            <Table
              columns={[
                { title: 'Function', dataIndex: 'function', key: 'function' },
                { title: 'Y1 (Million)', dataIndex: 'y1_opex', key: 'y1_opex', render: (v: number) => formatMillions(v, 2) },
                { title: 'Y2 (Million)', dataIndex: 'y2_opex', key: 'y2_opex', render: (v: number) => formatMillions(v, 2) },
                { title: 'Y3 (Million)', dataIndex: 'y3_opex', key: 'y3_opex', render: (v: number) => formatMillions(v, 2) },
                { title: 'Y5 (Million)', dataIndex: 'y5_opex', key: 'y5_opex', render: (v: number) => formatMillions(v, 2) },
              ]}
              dataSource={Object.entries(selected.opex_by_function).map(([func, details]) => ({
                key: func,
                function: func.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                y1_opex: details.year_1_opex ?? 0,
                y2_opex: details.year_2_opex ?? 0,
                y3_opex: details.year_3_opex ?? 0,
                y5_opex: details.year_5_opex ?? 0,
              }))}
              pagination={false}
              size="small"
            />
          </Card>

          <Card title={<><CalendarOutlined /> Annual Cashflow Waterfall</>} size="small">
            <Table
              columns={[
                { title: 'Year', dataIndex: 'year', key: 'year' },
                {
                  title: 'Capex',
                  dataIndex: 'capex',
                  key: 'capex',
                  render: (v: number) => <span style={{ color: v < 0 ? '#ff4d4f' : '#52c41a' }}>{formatMillions(v)}</span>,
                },
                {
                  title: 'Opex',
                  dataIndex: 'opex',
                  key: 'opex',
                  render: (v: number) => <span style={{ color: '#ff4d4f' }}>{formatMillions(v)}</span>,
                },
                {
                  title: 'Revenue',
                  dataIndex: 'revenue',
                  key: 'revenue',
                  render: (v: number) => <span style={{ color: '#52c41a' }}>{formatMillions(v)}</span>,
                },
                {
                  title: 'Net Cashflow',
                  dataIndex: 'net_cashflow',
                  key: 'net_cashflow',
                  render: (v: number) => <strong style={{ color: v < 0 ? '#ff4d4f' : '#52c41a' }}>{formatMillions(v)}</strong>,
                },
              ]}
              dataSource={Object.entries(selected.annual_cashflow).map(([yr, details], idx) => ({
                key: yr,
                year: `Year ${idx + 1}`,
                capex: details.capex,
                opex: -details.opex,
                revenue: details.revenue,
                net_cashflow: details.net_cashflow,
              }))}
              pagination={false}
              size="small"
            />
          </Card>

          {selected.sensitivity_tornado ? (
            <Card title="Sensitivity Analysis (Tornado)" size="small">
              <p><strong>Top Driver:</strong> {selected.sensitivity_tornado.top_driver}</p>
              <Table
                columns={[
                  { title: 'Variable', dataIndex: 'variable', key: 'variable' },
                  { title: 'Downside NPV', dataIndex: 'downside', key: 'downside', render: (v: number) => formatMillions(v) },
                  { title: 'Upside NPV', dataIndex: 'upside', key: 'upside', render: (v: number) => formatMillions(v) },
                  { title: 'Sensitivity', dataIndex: 'sensitivity', key: 'sensitivity', render: (v: number) => `${v}%` },
                ]}
                dataSource={Object.entries(selected.sensitivity_tornado.variables).map(([v, details]) => ({
                  key: v,
                  variable: v.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
                  downside: details.impact_range_musd?.[0] ?? 0,
                  upside: details.impact_range_musd?.[1] ?? 0,
                  sensitivity: details.sensitivity_pct_per_10pct ?? 0,
                }))}
                pagination={false}
                size="small"
              />
            </Card>
          ) : null}
        </>
      )}
    </div>
  )
}

export default FinancialDetailTab
