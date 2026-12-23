import { getSharedSocket, useSocketStatus } from '@/services/socket'

const useWebSocket = () => {
  const status = useSocketStatus()
  const socket = getSharedSocket()
  return { socket, connected: status === 'connected', status }
}

export default useWebSocket
