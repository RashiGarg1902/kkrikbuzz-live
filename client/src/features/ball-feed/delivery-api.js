import { useQuery } from '@tanstack/react-query'
import { matchKeys } from '../match/match-queries.js'
import { apiRequest } from '../../services/api-client.js'

export function getDeliveriesBefore(publicId, beforeSeq) {
  return apiRequest(`/api/v1/matches/${publicId}/deliveries?beforeSeq=${beforeSeq}&limit=20`)
}

export function useDeliveryHistory(publicId = 'demo', enabled = true) {
  return useQuery({
    queryKey: matchKeys.deliveries(publicId),
    queryFn: () => getDeliveriesBefore(publicId, Number.MAX_SAFE_INTEGER),
    enabled,
  })
}
