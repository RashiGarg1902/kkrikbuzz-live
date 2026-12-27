import { AppHeader, AppNavigation, AppShell, Card, PageContainer } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'
import { useMatchSnapshot } from './match-queries.js'

export default function MatchDashboard() {
  const snapshotQuery = useMatchSnapshot('demo')
  const loading = snapshotQuery.isPending
  const error = snapshotQuery.error?.message ?? null
  const matchNotFound = snapshotQuery.error?.status === 404
  const snapshot = snapshotQuery.data ?? null

  const match = snapshot?.match ?? null
  const cycle = match?.cycle ?? null
  const homeTeam = cycle?.homeTeam
  const awayTeam = cycle?.awayTeam
  const openMatch = () => {
    window.location.hash = '/match/demo'
  }

  return (
    <AppShell>
      <AppHeader title="Match dashboard" status={null}>
        <AppNavigation items={[{ href: '#main-content', label: 'Matches' }]} />
      </AppHeader>
      <PageContainer id="main-content" className="dashboard-view" tabIndex="-1">
        <header className="match-view__title">
          <h1>Match dashboard</h1>
          <p>Discover the active public match.</p>
        </header>

        {loading && (
          <Card>
            <LoadingState label="Loading active match…" />
          </Card>
        )}
        {!loading && error && !matchNotFound && !match && (
          <ErrorState
            title="Unable to load matches"
            message={error}
            onRetry={() => snapshotQuery.refetch()}
          />
        )}
        {!loading && (!error || matchNotFound) && !match && (
          <EmptyState
            title="No match available"
            message="The active demo match could not be found."
          />
        )}
        {!loading && match && (
          <Card className="match-summary-card">
            <div className="match-summary-card__heading">
              <div>
                <span className="match-summary-card__eyebrow">Active demo match</span>
                <h2>{homeTeam?.name && awayTeam?.name
                  ? `${homeTeam.name} vs ${awayTeam.name}`
                  : 'Match details unavailable'}</h2>
              </div>
              {cycle?.status && (
                <span className="match-status">{cycle.status}</span>
              )}
            </div>
            {cycle ? (
              <dl className="match-summary-card__details">
                {cycle.cycleNumber != null && (
                  <>
                    <dt>Cycle</dt>
                    <dd>{cycle.cycleNumber}</dd>
                  </>
                )}
                {homeTeam?.name && (
                  <>
                    <dt>Home</dt>
                    <dd>{homeTeam.name}</dd>
                  </>
                )}
                {awayTeam?.name && (
                  <>
                    <dt>Away</dt>
                    <dd>{awayTeam.name}</dd>
                  </>
                )}
              </dl>
            ) : (
              <p>No current cycle information is available.</p>
            )}
            <button type="button" className="match-summary-card__action" onClick={openMatch}>
              Open demo match
            </button>
          </Card>
        )}
      </PageContainer>
    </AppShell>
  )
}

