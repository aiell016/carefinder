import { ref } from 'vue'

export const account = ref(null)
export async function request(path, { method = 'GET', body, signal } = {}) {
  const response = await fetch('/api' + path, {
    method, signal, credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (response.status === 204) return {}
  const data = await response.json()
  if (!response.ok) {
    if (response.status === 401 && (!path.startsWith('/users/') || path.startsWith('/users/admin/'))) account.value = null
    throw new Error(data.error || 'Request failed.')
  }
  return { data, total: Number(response.headers.get('X-Total-Count') || 0) }
}

export function setAccount(user) {
  // Legacy API clients need the token in the response. The web app uses its HttpOnly cookie.
  account.value = { email: user.email, firstName: user.firstName, lastName: user.lastName, admin: user.admin }
}
