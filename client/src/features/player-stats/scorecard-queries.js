import { useQuery } from '@tanstack/react-query'
import { matchKeys } from '../match/match-queries.js'
import { apiRequest } from '../../services/api-client.js'

export function useMatchScorecard(publicId = 'demo') {
  return useQuery({
    queryKey: matchKeys.scorecard(publicId),
    queryFn: () => apiRequest(`/api/v1/matches/${publicId}/scorecard`),
  })
}
