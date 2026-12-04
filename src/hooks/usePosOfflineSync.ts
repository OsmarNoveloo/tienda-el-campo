import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'react-toastify'
import { api } from '../lib/apiClient'
import { getLocalISOString } from '../lib/dateUtils'
import {
  getPendingVentas,
  isAuthError,
  isRetryableError,
  removePendingVenta,
  updatePendingVenta,
  type PendingVenta,
} from '../lib/posOfflineDB'

// Cada cuánto se reintenta la cola mientras haya ventas pendientes. El evento "online" no basta:
// la red puede regresar antes que el servidor, o la venta pudo fallar sin que el navegador
// llegara a marcarse como desconectado.
const RETRY_INTERVAL_MS = 30_000
// Las que el servidor rechazó también se reintentan solas (el backend ahora completa o
// reacomoda la venta en vez de rechazarla), pero con más espera para no saturarlo
const RETRY_RECHAZADA_MS = 3 * 60_000
export const VENTA_TIMEOUT_MS = 20_000

function tocaReintentar(venta: PendingVenta, manual: boolean) {
  if (manual || !venta.rechazada) return true
  const ultimo = venta.ultimoIntento ? new Date(venta.ultimoIntento).getTime() : 0
  return Number.isNaN(ultimo) || Date.now() - ultimo >= RETRY_RECHAZADA_MS
}

type SyncResult = 'ok' | 'retry' | 'auth' | 'rechazada'

async function syncOne(venta: PendingVenta): Promise<SyncResult> {
  try {
    // Reenviar es seguro: si la venta ya se había guardado (solo se perdió la respuesta),
    // el backend la reconoce por el folio y la regresa sin duplicarla
    await api.post(
      '/ventas',
      {
        ...venta.ventaPayload,
        detalle: venta.detallePayload,
        movimientos: venta.movimientosPayload,
        credito: venta.creditoPayload,
      },
      { timeoutMs: VENTA_TIMEOUT_MS, skipAuthRedirect: true },
    )
    await removePendingVenta(venta.localId!)
    return 'ok'
  } catch (err) {
    const result: SyncResult = isAuthError(err) ? 'auth' : isRetryableError(err) ? 'retry' : 'rechazada'
    await updatePendingVenta({
      ...venta,
      intentos: (venta.intentos ?? 0) + 1,
      ultimoError: (err as Error)?.message ?? 'Error desconocido',
      ultimoIntento: getLocalISOString(),
      rechazada: result === 'rechazada',
    }).catch(() => { /* si no se pudo anotar el error, la venta sigue en la cola igual */ })
    return result
  }
}

// Evita que dos pestañas del POS manden la misma cola al mismo tiempo
async function withSyncLock(fn: () => Promise<void>) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    await navigator.locks.request('pos-ventas-sync', { ifAvailable: true }, async (lock) => {
      if (lock) await fn()
    })
    return
  }
  await fn()
}

type Options = {
  onSyncComplete?: () => void
  // Se llama cuando el servidor responde que la sesión venció; las ventas siguen en la cola
  onAuthExpired?: () => void
}

export function usePosOfflineSync({ onSyncComplete, onAuthExpired }: Options = {}) {
  const [isOnline, setIsOnline] = useState(() => navigator.onLine)
  const [pendingVentas, setPendingVentas] = useState<PendingVenta[]>([])
  const [isSyncing, setIsSyncing] = useState(false)
  const syncingRef = useRef(false)

  const refreshPendingCount = useCallback(async () => {
    setPendingVentas(await getPendingVentas())
  }, [])

  // manual: lo pidió el cajero desde el botón; también reintenta las rechazadas y avisa de fallas
  const syncPendingVentas = useCallback(async (manual = false) => {
    if (syncingRef.current || !navigator.onLine) return
    syncingRef.current = true
    setIsSyncing(true)

    try {
      await withSyncLock(async () => {
        const pending = (await getPendingVentas()).filter((v) => tocaReintentar(v, manual))
        if (pending.length === 0) return

        let synced = 0
        let pendientes = 0
        const rechazadas: PendingVenta[] = []

        for (const venta of pending) {
          const result = await syncOne(venta)
          if (result === 'ok') {
            synced++
            continue
          }
          if (result === 'auth') {
            toast.warning('La sesión venció. Inicia sesión de nuevo: las ventas pendientes siguen guardadas y se enviarán solas.', { autoClose: false })
            onAuthExpired?.()
            return
          }
          if (result === 'rechazada') {
            if (manual || !venta.rechazada) rechazadas.push(venta)
          } else {
            pendientes++
          }
        }

        if (synced > 0) {
          toast.success(`${synced} venta${synced > 1 ? 's' : ''} sincronizada${synced > 1 ? 's' : ''} con el servidor`)
          onSyncComplete?.()
        }
        for (const venta of rechazadas) {
          toast.error(`El servidor rechazó la venta ${venta.folio}. Revísala en "Ventas pendientes".`, { autoClose: false })
        }
        if (manual && pendientes > 0) {
          toast.error(`${pendientes} venta${pendientes > 1 ? 's' : ''} no se pudieron enviar todavía; se reintentará automáticamente`)
        }
      })
    } finally {
      await refreshPendingCount()
      setIsSyncing(false)
      syncingRef.current = false
    }
  }, [refreshPendingCount, onSyncComplete, onAuthExpired])

  const descartarVenta = useCallback(async (localId: number) => {
    await removePendingVenta(localId)
    await refreshPendingCount()
  }, [refreshPendingCount])

  const pendingCount = pendingVentas.length
  // Mientras quede cualquier venta en la cola se sigue intentando subirla
  const reintentables = pendingCount > 0

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial de la cola guardada en IndexedDB
    void refreshPendingCount()

    const handleOnline = () => { setIsOnline(true); void syncPendingVentas() }
    const handleOffline = () => setIsOnline(false)
    const handleVisible = () => { if (document.visibilityState === 'visible') void syncPendingVentas() }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    document.addEventListener('visibilitychange', handleVisible)

    if (navigator.onLine) void syncPendingVentas()

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      document.removeEventListener('visibilitychange', handleVisible)
    }
  }, [refreshPendingCount, syncPendingVentas])

  useEffect(() => {
    if (!reintentables) return
    const interval = setInterval(() => void syncPendingVentas(), RETRY_INTERVAL_MS)
    return () => clearInterval(interval)
  }, [reintentables, syncPendingVentas])

  return { isOnline, pendingCount, pendingVentas, isSyncing, syncPendingVentas, refreshPendingCount, descartarVenta }
}
