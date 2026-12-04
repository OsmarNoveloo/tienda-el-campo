import { useState } from 'react'
import { AlertCircle, CloudUpload, RefreshCw, Trash2, X } from 'lucide-react'
import type { PendingVenta } from '../../lib/posOfflineDB'
import ConfirmDialog from '../common/ConfirmDialog'

interface Props {
  ventas: PendingVenta[]
  isOnline: boolean
  isSyncing: boolean
  // Descartar pierde la venta: solo un administrador puede hacerlo
  puedeDescartar: boolean
  onReintentar: () => void
  onDescartar: (localId: number) => void
  onClose: () => void
}

function formatFechaHora(iso: string) {
  return new Date(iso).toLocaleString('es-MX', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

function totalDe(venta: PendingVenta) {
  return Number(venta.ventaPayload.total ?? 0)
}

export default function PosVentasPendientes({
  ventas,
  isOnline,
  isSyncing,
  puedeDescartar,
  onReintentar,
  onDescartar,
  onClose,
}: Props) {
  const [porDescartar, setPorDescartar] = useState<PendingVenta | null>(null)

  const confirmarDescarte = () => {
    if (!porDescartar?.localId) return
    onDescartar(porDescartar.localId)
    setPorDescartar(null)
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-xl shadow-xl max-h-[90vh] flex flex-col">

        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="bg-blue-50 rounded-lg p-1.5">
              <CloudUpload size={16} className="text-blue-600" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-gray-800">Ventas pendientes de enviar</h2>
              <p className="text-xs text-gray-500">Guardadas en este equipo, aún no están en el servidor</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100"
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {ventas.length === 0 ? (
            <div className="p-10 text-center">
              <CloudUpload className="mx-auto text-gray-200 mb-3" size={40} />
              <p className="text-sm text-gray-400">Todas las ventas están en el servidor.</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {ventas.map((venta) => (
                <div key={venta.localId} className="flex items-start gap-2 px-4 py-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gray-800 truncate">
                      {venta.folio}
                      {venta.creditoPayload && (
                        <span className="ml-1.5 text-[10px] font-semibold text-amber-600 uppercase">crédito</span>
                      )}
                    </p>
                    <p className="text-xs text-gray-400">
                      {formatFechaHora(venta.createdAt)}
                      {venta.intentos ? ` · ${venta.intentos} intento${venta.intentos === 1 ? '' : 's'}` : ''}
                    </p>
                    {venta.ultimoError && (
                      <p className={`mt-1 text-xs flex items-start gap-1 ${venta.rechazada ? 'text-red-600' : 'text-amber-700'}`}>
                        <AlertCircle size={12} className="shrink-0 mt-0.5" />
                        <span className="wrap-break-word">
                          {venta.rechazada ? 'Rechazada (se reintenta cada pocos minutos): ' : 'Se reintentará: '}
                          {venta.ultimoError}
                        </span>
                      </p>
                    )}
                  </div>
                  <span className="shrink-0 text-sm font-bold text-gray-700">${totalDe(venta).toFixed(2)}</span>
                  {puedeDescartar && (
                    <button
                      type="button"
                      onClick={() => setPorDescartar(venta)}
                      className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"
                      title="Descartar"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {ventas.length > 0 && (
          <div className="px-5 py-3 border-t border-gray-100 shrink-0">
            <button
              type="button"
              onClick={onReintentar}
              disabled={isSyncing || !isOnline}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 text-white py-2.5 text-sm font-semibold hover:bg-blue-700 disabled:opacity-60"
            >
              <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} />
              {!isOnline ? 'Sin conexión' : isSyncing ? 'Enviando...' : 'Reintentar envío'}
            </button>
          </div>
        )}
      </div>

      {porDescartar && (
        <ConfirmDialog
          title="¿Descartar esta venta pendiente?"
          description={`${porDescartar.folio} · $${totalDe(porDescartar).toFixed(2)} — la venta NO quedará registrada ni descontará inventario. Esta acción no se puede deshacer.`}
          confirmLabel="Sí, descartar"
          onConfirm={confirmarDescarte}
          onCancel={() => setPorDescartar(null)}
        />
      )}
    </div>
  )
}
