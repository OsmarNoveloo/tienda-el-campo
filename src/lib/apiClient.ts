const BASE_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:3000') + '/api'

const TOKEN_KEY = 'tienda-auth-token'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token)
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY)
}

export type RequestOptions = {
  // Sin límite, una petición con señal intermitente puede quedarse colgada indefinidamente
  timeoutMs?: number
  // Para quien necesita guardar algo antes de salir (ej. la venta en la cola offline):
  // recibe el 401 como error normal en lugar de que se redirija al login de inmediato
  skipAuthRedirect?: boolean
}

export type ApiError = Error & { status?: number; timeout?: boolean }

async function request<T>(method: string, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const controller = options.timeoutMs ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), options.timeoutMs) : null

  let res: Response
  try {
    res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
    })
  } catch (err) {
    if (controller?.signal.aborted) {
      const error = new Error('Tiempo de espera agotado (network timeout)') as ApiError
      error.timeout = true
      throw error
    }
    throw err
  } finally {
    if (timer) clearTimeout(timer)
  }

  if (res.status === 401 && !path.startsWith('/auth/') && !options.skipAuthRedirect) {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem('tienda-auth-user')
    window.location.href = '/login'
    throw new Error('Sesión expirada')
  }

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    const error = new Error(data.error ?? `Error ${res.status}`) as ApiError
    error.status = res.status
    throw error
  }

  return res.json() as Promise<T>
}

export const api = {
  get:    <T>(path: string, options?: RequestOptions)                 => request<T>('GET',    path, undefined, options),
  post:   <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('POST',   path, body, options),
  put:    <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PUT',    path, body, options),
  patch:  <T>(path: string, body?: unknown, options?: RequestOptions) => request<T>('PATCH',  path, body, options),
  delete: <T>(path: string, options?: RequestOptions)                 => request<T>('DELETE', path, undefined, options),
}
