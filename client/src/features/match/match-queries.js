import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '../../services/api-client.js'

export const matchKeys = {
  all: ['match'],
  snapshot: (publicId) => ['match', publicId, 'snapshot'],
  scorecard: (publicId) => ['match', publicId, 'scorecard'],
  leaderboard: (publicId) => ['match', publicId, 'leaderboard'],
  predictions: (publicId, userId) =>
    ['match', publicId, 'predictions', userId],
  deliveries: (publicId) => ['match', publicId, 'deliveries'],
  chat: (publicId) => ['match', publicId, 'chat-history'],
}

export function getMatchSnapshot(publicId = 'demo') {
  return apiRequest(`/api/v1/matches/${publicId}/snapshot`)
}

export function useMatchSnapshot(publicId = 'demo') {
  return useQuery({
    queryKey: matchKeys.snapshot(publicId),
    queryFn: () => getMatchSnapshot(publicId),
    refetchInterval: 10_000,
  })
}

