import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'
import OverNavigation from '../ball-feed/OverNavigation.jsx'
import { useOverNavigation } from '../ball-feed/use-over-navigation.js'
import { commentaryForOver } from './commentary-for-over.js'

export default function CommentaryPanel({
  matchState,
  deliveries,
  historyLoading,
  deliveryHistoryError,
  historyError,
  deliveryQuery,
  historyHasMore,
  deliveryHistoryExtra,
  historyLoadingMore,
  loadMoreDeliveries,
}) {
  const { overs, currentIndex, visibleDeliveries, setSelectedSequence } = useOverNavigation(deliveries)
  const commentary = commentaryForOver(visibleDeliveries, matchState.commentary)

  return (
    <Card id="commentary" className="commentary-card">
      <h2>Commentary</h2>
      {historyLoading && deliveries.length === 0 ? (
        <LoadingState label="Loading commentary…" compact />
      ) : (
        <>
          {deliveryHistoryError && (
            <ErrorState
              title="Unable to load commentary history"
              message={deliveryHistoryError}
              onRetry={historyError ? loadMoreDeliveries : () => deliveryQuery.refetch()}
            />
          )}
          {visibleDeliveries.length > 0 && (
            <OverNavigation overs={overs} currentIndex={currentIndex} setSelectedSequence={setSelectedSequence} />
          )}
          {commentary.length === 0 && !deliveryHistoryError ? (
            <EmptyState
              title="No commentary yet"
              message={visibleDeliveries.length ? 'Commentary for this over will appear here when available.' : 'Commentary will appear as the match progresses.'}
            />
          ) : (
            <ol className="event-list">
              {commentary.map((item) => (
                <li key={item.seq}>
                  <span>Delivery {item.seq}</span>
                  <strong>{item.content}</strong>
                </li>
              ))}
            </ol>
          )}
          {currentIndex === 0 && historyHasMore && (deliveryHistoryExtra.length > 0 || deliveryQuery.data?.deliveries?.length === 20) && (
            <button type="button" className="ball-feed__load-more" disabled={historyLoadingMore} onClick={loadMoreDeliveries}>
              {historyLoadingMore ? 'Loading…' : 'Load more deliveries'}
            </button>
          )}
        </>
      )}
    </Card>
  )
}
