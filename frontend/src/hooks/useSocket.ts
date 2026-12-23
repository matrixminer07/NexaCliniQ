import { useCallback } from 'react'
import { getSharedSocket, useSocketStatus } from '@/services/socket'

export function useSocket() {
  const status = useSocketStatus()

  const emit = useCallback((event: string, data: unknown) => {
    getSharedSocket()?.emit(event, data)
  }, [])

  const on = useCallback((event: string, cb: (data: unknown) => void) => {
    const ws = getSharedSocket()
    if (!ws) return () => undefined
    ws.on(event, cb)
    return () => {
      ws.off(event, cb)
    }
  }, [])

  return { emit, on, status }
}
