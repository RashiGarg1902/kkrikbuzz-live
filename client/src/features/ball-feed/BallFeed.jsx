import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'
import OverNavigation from './OverNavigation.jsx'
import { useOverNavigation } from './use-over-navigation.js'

function formatExtraLabel(delivery) {
  if (!Array.isArray(delivery.extras) || delivery.extras.length === 0) return null
  return delivery.extras
    .map((extra) => `${extra.type?.replaceAll('_', ' ') ?? 'Extra'} ${extra.runs ?? ''}`.trim())
    .join(', ')
}

export default function BallFeed({
  historyLoading,
  deliveryHistoryError,
  historyError,
  loadMoreDeliveries,
  deliveryQuery,
  deliveries,
  matchState,
  historyHasMore,
  deliveryHistoryExtra,
  historyLoadingMore,
}) {
  const { overs, currentIndex, visibleDeliveries, setSelectedSequence } = useOverNavigation(deliveries)

  return (
    <Card id="ball-feed">
      <h2>Ball feed</h2>
      {historyLoading && deliveries.length === 0 ? (
        <LoadingState label="Loading ball feed…" compact />
      ) : (
        <>
          {deliveryHistoryError && (
            <ErrorState
              title="Unable to load ball feed"
              message={deliveryHistoryError}
              onRetry={historyError ? loadMoreDeliveries : () => deliveryQuery.refetch()}
            />
          )}
          {deliveries.length === 0 && !deliveryHistoryError && (
            <EmptyState title="No balls yet" message="Ball-by-ball updates will appear here." />
          )}
          {deliveries.length > 0 && <>
            <OverNavigation overs={overs} currentIndex={currentIndex} setSelectedSequence={setSelectedSequence} />
            <ol className="ball-feed ball-feed--deliveries">
            {visibleDeliveries.map((delivery) => {
              const commentary = matchState.commentary.find(
                (frame) => frame.deliverySeq === delivery.seq,
              ) ?? delivery.commentary
              const extraLabel = formatExtraLabel(delivery)
              return (
                <li key={delivery.deliveryId ?? delivery.seq}>
                  <div className="delivery-item__identity">
                    <strong>{delivery.inningsNumber ? `Innings ${delivery.inningsNumber} · ` : ''}{`Over ${delivery.overNumber}, attempt ${delivery.attemptNumber}`}</strong>
                    <span>Ball {delivery.seq}</span>
                  </div>
                  <div className="delivery-item__result">
                    <span>Batter: {delivery.striker?.name ?? 'Player unavailable'} · Bowler: {delivery.bowler?.name ?? 'Player unavailable'}</span>
                    <strong>{delivery.dismissal ? delivery.dismissal.type?.replaceAll('_', ' ') : `${delivery.totalRuns} run${delivery.totalRuns === 1 ? '' : 's'}`}</strong>
                    <span>Batter runs: {delivery.batterRuns}</span>
                    {extraLabel && <span>Extras: {extraLabel}</span>}
                    {!delivery.isLegal && <span className="delivery-item__illegal">Illegal delivery</span>}
                    {commentary?.content && <span className="delivery-item__commentary">{commentary.content}</span>}
                    {commentary?.status === 'PENDING' && <span>Commentary pending</span>}
                    {commentary?.status === 'FAILED' && <span>Commentary unavailable</span>}
                  </div>
                </li>
              )
            })}
          </ol></>}
          {currentIndex === 0 && historyHasMore && (deliveryHistoryExtra.length > 0 || deliveryQuery.data?.deliveries?.length === 20) && <button
            type="button"
            className="ball-feed__load-more"
            disabled={historyLoadingMore}
            onClick={loadMoreDeliveries}
          >
            {historyLoadingMore ? 'Loading…' : 'Load more deliveries'}
          </button>}
        </>
      )}
    </Card>
  )
}
