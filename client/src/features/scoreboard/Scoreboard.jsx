import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'

export default function Scoreboard({
  snapshotQuery,
  connection,
  score,
  homeTeam,
  awayTeam,
  scoreboardStatus,
  overs,
}) {
  return (
    <Card
      id="match-summary"
      className="score-card"
      aria-live="polite"
      aria-busy={connection === 'connecting'}
    >
      {snapshotQuery.isError && !snapshotQuery.data ? (
        <ErrorState
          title="Unable to load the score"
          message={snapshotQuery.error.message}
          onRetry={() => snapshotQuery.refetch()}
        />
      ) : !score && connection === 'connecting' ? (
        <LoadingState label="Connecting to the live match…" compact />
      ) : score ? (
        <>
          <div className="score-card__teams">
            {homeTeam?.shortName && awayTeam?.shortName ? (
              <span>
                {homeTeam.shortName}
                {' vs '}
                {awayTeam.shortName}
              </span>
            ) : (
              <span>Live score</span>
            )}
            {scoreboardStatus && (
              <span className="score-card__status">{scoreboardStatus}</span>
            )}
          </div>
          <div className="score-card__main">
            <strong>{`${score.runs}/${score.wickets}`}</strong>
            <span>{overs} overs</span>
          </div>
          <dl className="score-card__details">
            {(score.currentRunRate ?? score.runRate) != null && (
              <>
                <dt>Run rate</dt>
                <dd>{score.currentRunRate ?? score.runRate}</dd>
              </>
            )}
            {score.target !== null && score.target !== undefined && (
              <>
                <dt>Target</dt>
                <dd>{score.target}</dd>
              </>
            )}
            {score.striker?.name && (
              <>
                <dt>Striker</dt>
                <dd>{score.striker.name}</dd>
              </>
            )}
            {score.bowler?.name && (
              <>
                <dt>Bowler</dt>
                <dd>{score.bowler.name}</dd>
              </>
            )}
          </dl>
        </>
      ) : connection === 'connected' ? (
        <EmptyState
          title="No score available"
          message="The match summary will appear when the first score update arrives."
        />
      ) : (
        <strong>Waiting for delivery</strong>
      )}
    </Card>
  )
}
