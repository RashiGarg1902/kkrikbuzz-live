import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'
import { scorecardStatusLabel } from './scorecard-status.js'

export default function Scorecard({
  scorecard,
  selectedInnings,
  setSelectedInningsId,
  scorecardLoading,
  scorecardError,
  scorecardQuery,
}) {
  return (
    <Card id="scorecard" className="scorecard-card commentary-card">
      <div className="scorecard-card__heading">
        <h2>Player scorecard</h2>
        {scorecard?.innings?.length > 1 && (
          <label>
            <span>Innings</span>
            <select
              value={selectedInnings?.inningsId ?? ''}
              onChange={(event) => setSelectedInningsId(event.target.value)}
            >
              {scorecard.innings.map((innings) => (
                <option key={innings.inningsId} value={innings.inningsId}>
                  {innings.inningsNumber}
                  {innings.battingTeam?.shortName
                    ? ` · ${innings.battingTeam.shortName}`
                    : ''}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {scorecardLoading ? (
        <LoadingState label="Loading player statistics…" compact />
      ) : scorecardError && !scorecard ? (
        <ErrorState
          title="Unable to load scorecard"
          message={scorecardError}
          onRetry={() => scorecardQuery.refetch()}
        />
      ) : !selectedInnings ? (
        <EmptyState
          title="No innings scorecard"
          message="The scorecard will appear after an innings is available."
        />
      ) : (
        <>
          <div className="scorecard-card__summary">
            <strong>
              {selectedInnings.battingTeam?.name ??
                `Innings ${selectedInnings.inningsNumber}`}
            </strong>
            <span>
              {selectedInnings.runs}/{selectedInnings.wickets}
              {' · '}
              {Math.floor(selectedInnings.legalBalls / 6)}.
              {selectedInnings.legalBalls % 6} overs
            </span>
            {selectedInnings.status && <span>{scorecardStatusLabel(selectedInnings.status)}</span>}
          </div>
          <p className="stat-section__scroll-hint">Scroll sideways to see all statistics.</p>

          <section className="stat-section" aria-labelledby="batting-heading">
            <h3 id="batting-heading">Batting</h3>
            {selectedInnings.batting?.length > 0 && (
              <p className="stat-section__explanation">
                Out means the player&apos;s turn at bat has ended. Not out means they have not been put out.
              </p>
            )}
            {selectedInnings.batting?.length ? (
              <div className="stat-table-wrap" role="region" aria-label="Batting statistics" tabIndex={0}>
                <table className="stat-table">
                  <thead>
                    <tr>
                      <th scope="col">Player</th>
                      <th scope="col">Runs scored</th>
                      <th scope="col">Balls faced</th>
                      <th scope="col">4-run hits</th>
                      <th scope="col">6-run hits</th>
                      <th scope="col">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedInnings.batting.map((row) => (
                      <tr key={row.id ?? row.playerId}>
                        <th scope="row">{row.player?.name ?? row.playerId}</th>
                        <td>{row.runs}</td>
                        <td>{row.ballsFaced}</td>
                        <td>{row.fours}</td>
                        <td>{row.sixes}</td>
                        <td>{row.dismissalStatus ? scorecardStatusLabel(row.dismissalStatus) : 'Unknown'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No batting statistics" message="Batting figures are not available yet." />
            )}
          </section>

          <section className="stat-section" aria-labelledby="bowling-heading">
            <h3 id="bowling-heading">Bowling</h3>
            {selectedInnings.bowling?.length > 0 && (
              <p className="stat-section__explanation">
                Overs show complete overs and extra legal balls: 2.3 means 2 overs and 3 balls.
              </p>
            )}
            {selectedInnings.bowling?.length ? (
              <div className="stat-table-wrap" role="region" aria-label="Bowling statistics" tabIndex={0}>
                <table className="stat-table">
                  <thead>
                    <tr>
                      <th scope="col">Player</th>
                      <th scope="col">Overs bowled</th>
                      <th scope="col">Runs given away</th>
                      <th scope="col">Wickets taken</th>
                      <th scope="col">Wide runs</th>
                      <th scope="col">No-ball runs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedInnings.bowling.map((row) => (
                      <tr key={row.id ?? row.playerId}>
                        <th scope="row">{row.player?.name ?? row.playerId}</th>
                        <td>{Math.floor(row.legalBalls / 6)}.{row.legalBalls % 6}</td>
                        <td>{row.runsConceded}</td>
                        <td>{row.wickets}</td>
                        <td>{row.wides}</td>
                        <td>{row.noBalls}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No bowling statistics" message="Bowling figures are not available yet." />
            )}
          </section>

          {selectedInnings.fielding?.length > 0 && (
            <section className="stat-section" aria-labelledby="fielding-heading">
              <h3 id="fielding-heading">Fielding</h3>
              <div className="stat-table-wrap" role="region" aria-label="Fielding statistics" tabIndex={0}>
                <table className="stat-table">
                  <thead>
                    <tr>
                      <th scope="col">Player</th>
                      <th scope="col">Catches</th>
                      <th scope="col">Run outs</th>
                      <th scope="col">Stumpings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selectedInnings.fielding.map((row) => (
                      <tr key={row.id ?? row.playerId}>
                        <th scope="row">{row.player?.name ?? row.playerId}</th>
                        <td>{row.catches}</td>
                        <td>{row.runOuts}</td>
                        <td>{row.stumpings}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {selectedInnings.fallOfWickets?.length > 0 && (
            <section className="stat-section" aria-labelledby="fow-heading">
              <h3 id="fow-heading">Fall of wickets</h3>
              <div className="fall-of-wickets">
                {selectedInnings.fallOfWickets.map((wicket) => (
                  <span key={`${wicket.deliverySeq}-${wicket.wicket}`}>
                    {wicket.wicket}–{wicket.score}
                  </span>
                ))}
              </div>
            </section>
          )}

          {selectedInnings.extras?.length > 0 && (
            <section className="stat-section" aria-labelledby="extras-heading">
              <h3 id="extras-heading">Extras</h3>
              <div className="fall-of-wickets">
                {selectedInnings.extras.map((extra, index) => (
                  <span key={`${extra.deliverySeq}-${extra.type}-${index}`}>
                    {extra.type?.replaceAll('_', ' ')} {extra.runs}
                  </span>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </Card>
  )
}
