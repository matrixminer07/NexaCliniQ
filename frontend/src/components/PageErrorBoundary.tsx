import { Component, type ReactNode } from 'react'

type PageErrorBoundaryProps = {
  children: ReactNode
  pageName: string
}

type PageErrorBoundaryState = {
  hasError: boolean
  error?: Error
}

export class PageErrorBoundary extends Component<PageErrorBoundaryProps, PageErrorBoundaryState> {
  state: PageErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(error: Error): PageErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch() {
    // Error details are captured in state and rendered safely inside the boundary.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" className="flex min-h-[240px] flex-col items-center justify-center p-10 text-center">
          <div className="mb-3 text-3xl font-semibold text-amber-300" aria-hidden="true">!</div>
          <h3 className="mb-2 text-lg font-semibold text-slate-100">{this.props.pageName} encountered an error</h3>
          <p className="mb-5 max-w-md text-sm text-slate-300">
            {this.state.error?.message || 'Unable to load this section. Try again or reload the page.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: undefined })}
              className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-5 py-2 text-sm font-medium text-emerald-200 hover:bg-emerald-500/25"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-white/20 bg-white/10 px-5 py-2 text-sm font-medium text-slate-100 hover:bg-white/20"
            >
              Reload page
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
