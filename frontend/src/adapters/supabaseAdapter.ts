import type { ZodType } from 'zod'
import { isPublishableSupabaseKey, type SupabaseConfig } from './config'
import { AdapterError, createMissingConfigError, type LoadState } from './errors'
import { createHttpClient } from './httpClient'

export interface SupabaseAdapterOptions {
  config: SupabaseConfig
  getAccessToken?: () => string | null
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export interface SupabaseAdapter {
  readonly isConfigured: boolean
  readonly missingKeys: string[]
  selectRows<T>(
    table: string,
    rowSchema: ZodType<T>,
    options?: {
      select?: string
      query?: Record<string, string | number | boolean | undefined>
      limit?: number
      signal?: AbortSignal
      requestKey?: string
    }
  ): Promise<LoadState<T[]>>
  insertRow<T>(
    table: string,
    payload: Record<string, unknown>,
    rowSchema: ZodType<T>
  ): Promise<T>
  deleteRow(table: string, matchColumn: string, matchValue: string): Promise<void>
}

export function createSupabaseAdapter(options: SupabaseAdapterOptions): SupabaseAdapter {
  const { config } = options
  const restBaseUrl = config.configured ? `${config.url}/rest/v1` : null

  const client = createHttpClient({
    baseUrl: restBaseUrl,
    timeoutMs: options.timeoutMs ?? 12_000,
    maxRetries: 1,
    // Modern sb_publishable_* keys are opaque keys, not JWTs — pass them only
    // via the `apikey` header unless a verified user access token is present.
    getAuthToken: () => {
      const userToken = options.getAccessToken?.()
      if (userToken) return userToken
      if (!config.configured || isPublishableSupabaseKey(config.anonKey)) return null
      return config.anonKey
    },
    fetchImpl: options.fetchImpl,
    credentials: 'omit',
    serviceLabel: 'Supabase',
  })

  function ensureConfigured(action: string): void {
    if (!config.configured) {
      throw createMissingConfigError(config.missingKeys, `Supabase (${action})`)
    }
  }

  function supabaseHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: config.anonKey,
      ...extra,
    }
  }

  return {
    get isConfigured() {
      return config.configured
    },
    get missingKeys() {
      return [...config.missingKeys]
    },
    async selectRows<T>(
      table: string,
      rowSchema: ZodType<T>,
      selectOpts: {
        select?: string
        query?: Record<string, string | number | boolean | undefined>
        limit?: number
        signal?: AbortSignal
        requestKey?: string
      } = {}
    ): Promise<LoadState<T[]>> {
      ensureConfigured(`read ${table}`)
      const params: Record<string, string | number | boolean | undefined> = {
        select: selectOpts.select ?? '*',
        ...(selectOpts.query ?? {}),
      }
      if (typeof selectOpts.limit === 'number') {
        params.limit = selectOpts.limit
      }

      const rawRows = await client.get<unknown[]>(table, undefined, {
        params,
        headers: supabaseHeaders(),
        signal: selectOpts.signal,
        requestKey: selectOpts.requestKey,
        unwrapDataEnvelope: false,
      })

      if (!Array.isArray(rawRows)) {
        throw new AdapterError({
          kind: 'validation',
          code: 'INVALID_RESPONSE_SHAPE',
          message: `Expected row array from Supabase table "${table}".`,
          retryable: false,
        })
      }

      const rows: T[] = []
      for (let idx = 0; idx < rawRows.length; idx += 1) {
        const parsed = rowSchema.safeParse(rawRows[idx])
        if (!parsed.success) {
          throw new AdapterError({
            kind: 'validation',
            code: 'INVALID_ROW_SHAPE',
            message: `Supabase row ${idx} in "${table}" failed schema validation.`,
            retryable: false,
          })
        }
        rows.push(parsed.data)
      }

      return {
        status: rows.length === 0 ? 'empty' : 'success',
        data: rows,
        error: null,
        lastUpdatedAt: Date.now(),
      }
    },
    async insertRow<T>(
      table: string,
      payload: Record<string, unknown>,
      rowSchema: ZodType<T>
    ): Promise<T> {
      ensureConfigured(`insert into ${table}`)
      const inserted = await client.post<unknown[]>(table, payload, undefined, {
        headers: supabaseHeaders({ Prefer: 'return=representation' }),
        unwrapDataEnvelope: false,
      })
      if (!Array.isArray(inserted) || inserted.length === 0) {
        throw new AdapterError({
          kind: 'server',
          code: 'SAVE_NOT_CONFIRMED',
          message: `Supabase did not confirm the saved row for "${table}".`,
          retryable: false,
        })
      }
      const parsed = rowSchema.safeParse(inserted[0])
      if (!parsed.success) {
        throw new AdapterError({
          kind: 'validation',
          code: 'INVALID_ROW_SHAPE',
          message: `Saved row returned from "${table}" did not match the expected schema.`,
          retryable: false,
        })
      }
      return parsed.data
    },
    async deleteRow(table: string, matchColumn: string, matchValue: string): Promise<void> {
      ensureConfigured(`delete from ${table}`)
      await client.delete<unknown>(table, undefined, {
        params: { [matchColumn]: `eq.${matchValue}` },
        headers: supabaseHeaders({ Prefer: 'return=minimal' }),
        unwrapDataEnvelope: false,
      })
    },
  }
}
