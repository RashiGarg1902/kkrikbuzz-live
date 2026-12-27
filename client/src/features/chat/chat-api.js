import { useQuery } from '@tanstack/react-query'
import { matchKeys } from '../match/match-queries.js'
import { apiRequest } from '../../services/api-client.js'

export function useChatHistory(publicId = 'demo', enabled = true, { since = 0, limit = 50 } = {}) {
  return useQuery({
    queryKey: [...matchKeys.chat(publicId), { since, limit }],
    queryFn: () => apiRequest(
      `/api/v1/matches/${publicId}/chat?since=${since}&limit=${limit}`,
    ),
    enabled,
  })
}

export function postChat(publicId, token, content) {
  return apiRequest(`/api/v1/matches/${publicId}/chat`, {
    method: 'POST', token, body: { content },
  })
}
