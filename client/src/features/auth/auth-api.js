import { apiRequest } from '../../services/api-client.js'

export function signup(name, email, password) {
  return apiRequest('/api/auth/signup', {
    method: 'POST', body: { name, email, password },
  })
}

export function login(email, password) {
  return apiRequest('/api/auth/login', {
    method: 'POST', body: { email, password },
  })
}
