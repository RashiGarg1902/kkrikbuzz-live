import { useQuery } from '@tanstack/react-query'
import { matchKeys } from '../match/match-queries.js'
import { apiRequest } from '../../services/api-client.js'

export function useLeaderboard(publicId = 'demo') {
  return useQuery({
    queryKey: matchKeys.leaderboard(publicId),
    queryFn: () => apiRequest(`/api/v1/matches/${publicId}/leaderboard?limit=50`),
    refetchInterval: 10_000,
  })
}
