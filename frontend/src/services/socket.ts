import { io, type Socket } from 'socket.io-client'
import { useEffect, useState } from 'react'
import { readAppConfig } from '@/adapters'
import { useAppStore } from '@/store'
import type { FeatureSet, PredictionResponse } from '@/types'

export type SocketConnectionStatus = 'disabled' | 'connecting' | 'connected' | 'disconnected'

const config = readAppConfig()
let sharedSocket: Socket | null = null
let connectionStatus: SocketConnectionStatus = config.socketUrl ? 'disconnected' : 'disabled'
const statusListeners = new Set<(status: SocketConnectionStatus) => void>()

function notifyStatus(next: SocketConnectionStatus): void {
  connectionStatus = next
  for (const listener of statusListeners) {
    listener(next)
  }
}

export function getSharedSocket(): Socket | null {
  if (!config.socketUrl) {
    return null
  }
  if (!sharedSocket) {
    notifyStatus('connecting')
    sharedSocket = io(config.socketUrl, {
      path: '/socket.io',
      transports: ['websocket', 'polling'],
      reconnectionAttempts: 8,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 8000,
    })
    sharedSocket.on('connect', () => notifyStatus('connected'))
    sharedSocket.on('disconnect', () => notifyStatus('disconnected'))
    sharedSocket.on('connect_error', () => notifyStatus('disconnected'))
  }
  return sharedSocket
}

export function disconnectSharedSocket(): void {
  if (sharedSocket) {
    sharedSocket.removeAllListeners()
    sharedSocket.disconnect()
    sharedSocket = null
  }
  notifyStatus(config.socketUrl ? 'disconnected' : 'disabled')
}

export function useSocketStatus(): SocketConnectionStatus {
  const [status, setStatus] = useState<SocketConnectionStatus>(connectionStatus)

  useEffect(() => {
    statusListeners.add(setStatus)
    setStatus(connectionStatus)
    return () => {
      statusListeners.delete(setStatus)
    }
  }, [])

  return status
}

export function useSocketPrediction(enabled: boolean): void {
  const setPrediction = useAppStore((s) => s.setPrediction)

  useEffect(() => {
    if (!enabled) return
    const ws = getSharedSocket()
    if (!ws) return
    const onResult = (payload: PredictionResponse) => setPrediction(payload)
    ws.on('prediction_result', onResult)
    return () => {
      ws.off('prediction_result', onResult)
    }
  }, [enabled, setPrediction])
}

export function emitRealtimePrediction(features: FeatureSet): void {
  getSharedSocket()?.emit('predict_realtime', features)
}

export function useSocketLiveStats(): SocketConnectionStatus {
  const setLiveMetrics = useAppStore((s) => s.setLiveMetrics)
  const status = useSocketStatus()

  useEffect(() => {
    const ws = getSharedSocket()
    if (!ws) return
    const onStats = (payload: { total_predictions?: number; pass_rate?: number; years_saved?: number }) => {
      setLiveMetrics({
        totalAnalysed: typeof payload.total_predictions === 'number' ? payload.total_predictions : null,
        passRate: typeof payload.pass_rate === 'number' ? payload.pass_rate : null,
        yearsSaved: typeof payload.years_saved === 'number' ? payload.years_saved : null,
      })
    }
    ws.on('stats_update', onStats)
    return () => {
      ws.off('stats_update', onStats)
    }
  }, [setLiveMetrics])

  return status
}
