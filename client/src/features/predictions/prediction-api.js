import { useQuery } from '@tanstack/react-query'
import { matchKeys } from '../match/match-queries.js'
import { apiRequest } from '../../services/api-client.js'

export function usePredictions(publicId = 'demo', token, userId) {
  return useQuery({
    queryKey: matchKeys.predictions(publicId, userId),
    queryFn: () => apiRequest(`/api/v1/matches/${publicId}/predictions`, { token }),
    enabled: Boolean(token),
  })
}

export function postPrediction(publicId, token, bucket) {
  return apiRequest(`/api/v1/matches/${publicId}/predictions`, {
    method: 'POST', token, body: { bucket },
  })
}
