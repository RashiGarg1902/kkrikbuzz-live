import { apiRequest } from '../../services/api-client.js'

export function postQuestion(publicId, question) {
  return apiRequest(`/api/v1/matches/${publicId}/ask`, {
    method: 'POST', body: { question },
  })
}
