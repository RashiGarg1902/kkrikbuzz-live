import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'

export default function Leaderboard({
  leaderboard,
  leaderboardLoading,
  leaderboardError,
  leaderboardQuery,
  authUser,
}) {
  return (
    <Card id="leaderboard" className="leaderboard-card">
      <div className="leaderboard-card__heading">
        <div>
          <h2>Leaderboard</h2>
          {leaderboard?.cycle && (
            <span>
              Cycle {leaderboard.cycle.cycleNumber} · {leaderboard.cycle.status}
            </span>
          )}
        </div>
        {leaderboard?.currentUserRank && (
          <span className="leaderboard-card__rank">
            Your rank #{leaderboard.currentUserRank}
          </span>
        )}
      </div>

      <p className="leaderboard-card__explanation">
        Points are your total for this match cycle. Evaluated is the number of predictions already scored.
      </p>

      {leaderboardLoading ? (
        <LoadingState label="Loading leaderboard…" compact />
      ) : leaderboardError && !leaderboard ? (
        <ErrorState
          title="Unable to load leaderboard"
          message={leaderboardError}
          onRetry={() => leaderboardQuery.refetch()}
        />
      ) : leaderboard?.entries?.length ? (
        <div className="stat-table-wrap">
          <table className="stat-table leaderboard-table">
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Fan</th>
                <th scope="col">Points</th>
                <th scope="col">Evaluated</th>
              </tr>
            </thead>
            <tbody>
              {leaderboard.entries.map((entry) => (
                <tr
                  key={entry.userId}
                  className={
                    entry.userId === authUser?.id
                      ? 'leaderboard-table__current'
                      : undefined
                  }
                >
                  <td>#{entry.rank}</td>
                  <th scope="row">{entry.name}</th>
                  <td>{entry.points}</td>
                  <td>{entry.evaluatedPredictions}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title="No evaluated predictions"
          message="The leaderboard will appear after predictions are evaluated."
        />
      )}
    </Card>
  )
}
