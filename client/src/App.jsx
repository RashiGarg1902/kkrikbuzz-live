import MatchDashboard from './features/match/MatchDashboard.jsx'
import { mergeDeliveryFeed } from './features/ball-feed/merge-deliveries.js'
import Scoreboard from './features/scoreboard/Scoreboard.jsx'
import BallFeed from './features/ball-feed/BallFeed.jsx'
import Scorecard from './features/player-stats/Scorecard.jsx'
import PredictionPanel from './features/predictions/PredictionPanel.jsx'
import Leaderboard from './features/leaderboard/Leaderboard.jsx'
import ChatPanel from './features/chat/ChatPanel.jsx'
import CommentaryPanel from './features/commentary/CommentaryPanel.jsx'
import AskMatch from './features/ask-match/AskMatch.jsx'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { createMatchSocket } from './realtime/match-socket.js'
import {
  applyChatFrame,
  applyCommentaryFrame,
  applyCurrentScoreSnapshot,
  applyDeliveryFrame,
  applySnapshotForReplay,
  applySubscribedFrame,
  createInitialMatchState,
} from './realtime/match-state.js'
import './App.css'
import {
  AppHeader,
  AppNavigation,
  AppShell,
  PageContainer,
  ResponsiveGrid,
} from './components/responsive-layout.jsx'
import { ErrorState } from './components/ui-states.jsx'
import { getMatchSnapshot, useMatchSnapshot, matchKeys } from './features/match/match-queries.js'
import { getDeliveriesBefore, useDeliveryHistory } from './features/ball-feed/delivery-api.js'
import { useChatHistory, postChat } from './features/chat/chat-api.js'
import { useLeaderboard } from './features/leaderboard/leaderboard-queries.js'
import { useMatchScorecard } from './features/player-stats/scorecard-queries.js'
import { usePredictions, postPrediction } from './features/predictions/prediction-api.js'
import { postQuestion } from './features/ask-match/ask-api.js'
import { login, signup } from './features/auth/auth-api.js'

function MatchCentre() {
  const queryClient = useQueryClient()
  const [connection, setConnection] = useState('connecting')
  const [authToken, setAuthToken] = useState(() => window.localStorage.getItem('krikbuzz-live:auth-token'))
  const [authUser, setAuthUser] = useState(() => {
    try {
      return JSON.parse(window.localStorage.getItem('krikbuzz-live:auth-user') ?? 'null')
    } catch {
      return null
    }
  })
  const [loginEmail, setLoginEmail] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [signupName, setSignupName] = useState('')
  const [authMode, setAuthMode] = useState('login')
  const [loginError, setLoginError] = useState(null)
  const [loginPending, setLoginPending] = useState(false)
  const [predictionPending, setPredictionPending] = useState(false)
  const [predictionError, setPredictionError] = useState(null)
  const [selectedBucket, setSelectedBucket] = useState(null)
  const [chatMessage, setChatMessage] = useState('')
  const [chatPending, setChatPending] = useState(false)
  const [chatError, setChatError] = useState(null)
  const [askQuestion, setAskQuestion] = useState('')
  const [askPending, setAskPending] = useState(false)
  const [askError, setAskError] = useState(null)
  const [askConversation, setAskConversation] = useState([])
  const [selectedInningsId, setSelectedInningsId] = useState(null)
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const [historyError, setHistoryError] = useState(null)
  const [historyHasMore, setHistoryHasMore] = useState(true)
  const [deliveryHistoryExtra, setDeliveryHistory] = useState([])
  const [matchState, setMatchState] = useState(createInitialMatchState)
  const matchStateRef = useRef(matchState)
  const socketRef = useRef(null)
  const recoverRef = useRef(null)
  const [socketAttempt, setSocketAttempt] = useState(0)
  const [error, setError] = useState(null)
  const snapshotQuery = useMatchSnapshot('demo')
  const deliveryQuery = useDeliveryHistory('demo', snapshotQuery.isSuccess)
  const chatHistoryQuery = useChatHistory('demo', snapshotQuery.isSuccess)
  const scorecardQuery = useMatchScorecard('demo')
  const predictionQuery = usePredictions('demo', authToken, authUser?.id ?? null)
  const leaderboardQuery = useLeaderboard('demo')
  const matchMetadata = snapshotQuery.data?.match ?? null
  const historyLoading = deliveryQuery.isPending
  const scorecard = scorecardQuery.data ?? null
  const scorecardLoading = scorecardQuery.isPending
  const scorecardError = scorecardQuery.error?.message ?? null
  const predictionState = predictionQuery.data ?? null
  const predictionLoading = predictionQuery.isPending
  const leaderboard = leaderboardQuery.data ?? null
  const leaderboardLoading = leaderboardQuery.isPending
  const leaderboardError = leaderboardQuery.error?.message ?? null
  const deliveryHistoryError = historyError ?? deliveryQuery.error?.message ?? null
  const deliveryHistoryBySeq = new Map()
  for (const delivery of deliveryQuery.data?.deliveries ?? []) {
    deliveryHistoryBySeq.set(delivery.seq, delivery)
  }
  for (const delivery of deliveryHistoryExtra) {
    deliveryHistoryBySeq.set(delivery.seq, delivery)
  }
  const deliveryHistory = [...deliveryHistoryBySeq.values()].sort(
    (a, b) => b.seq - a.seq,
  )
  const chatHistory = chatHistoryQuery.data?.messages ?? []
  const chatMessagesBySeq = new Map()
  for (const item of chatHistory) chatMessagesBySeq.set(item.chatSeq, item)
  for (const frame of matchState.chat) {
    chatMessagesBySeq.set(frame.chatSeq, {
      chatSeq: frame.chatSeq,
      eventId: frame.eventId,
      message: frame.message,
    })
  }
  const chatMessages = [...chatMessagesBySeq.values()].sort(
    (a, b) => a.chatSeq - b.chatSeq,
  )

  useEffect(() => {
    if (!snapshotQuery.isSuccess) return
    let active = true
    let recovering = false
    function updateMatchState(update) {
      const next = update(matchStateRef.current)
      matchStateRef.current = next
      setMatchState(next)
      return next
    }

    const initialSnapshot = queryClient.getQueryData(matchKeys.snapshot('demo'))
    const previous = matchStateRef.current
    const initialized = applySnapshotForReplay(previous, initialSnapshot)
    if (initialized === previous || initialized.matchId !== 'demo') {
      setConnection('resync_required')
      setError('The server returned an invalid match snapshot.')
      return
    }
    updateMatchState(() => initialized)
    setError(null)

    async function recover() {
      if (recovering || !active) return
      recovering = true
      socketRef.current?.suspend()
      setConnection('resync_required')
      setError(null)
      try {
        const snapshot = await getMatchSnapshot('demo')
        if (!active) return
        const previous = matchStateRef.current
        const next = applySnapshotForReplay(previous, snapshot)
        if (next === previous || next.matchId !== 'demo') throw new Error('The server returned an invalid match snapshot.')
        updateMatchState(() => next)
        setDeliveryHistory([])
        setHistoryHasMore(true)
        queryClient.setQueryData(matchKeys.snapshot('demo'), snapshot)
        for (const key of [
          matchKeys.deliveries('demo'),
          matchKeys.chat('demo'),
          matchKeys.scorecard('demo'),
          matchKeys.leaderboard('demo'),
          ['match', 'demo', 'predictions'],
        ]) {
          queryClient.invalidateQueries({ queryKey: key })
        }
        socketRef.current?.retry({
          lastBallSeq: next.lastBallSeq,
          lastChatSeq: next.lastChatSeq,
          lastCommentarySeq: next.lastCommentarySeq,
        })
      } catch (fetchError) {
        if (active) setError(fetchError.message)
      } finally {
        recovering = false
      }
    }
    recoverRef.current = recover
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socketUrl =
      import.meta.env.VITE_WS_URL ??
      `${protocol}//${window.location.host}/ws`

    const socket = createMatchSocket({
      url: socketUrl,
      matchId: 'demo',
      getCursors: () => ({
        lastBallSeq: matchStateRef.current.lastBallSeq,
        lastChatSeq: matchStateRef.current.lastChatSeq,
        lastCommentarySeq: matchStateRef.current.lastCommentarySeq,
      }),
      onSubscribed: (frame) => {
        const previous = matchStateRef.current
        const next = applySubscribedFrame(previous, frame)
        if (next === previous) {
          void recover()
          return false
        }
        updateMatchState(() => next)
        setConnection('connected')
      },
      onDelivery: (frame) => {
        const previous = matchStateRef.current
        const next = updateMatchState((current) => applyDeliveryFrame(current, frame))
        if (next.resyncRequired) {
          void recover()
        } else if (next.lastBallSeq > previous.lastBallSeq) {
          if (!frame.delivery.striker?.name || !frame.delivery.bowler?.name) {
            queryClient.invalidateQueries({ queryKey: matchKeys.deliveries('demo') })
          }
          for (const key of [
            matchKeys.snapshot('demo'),
            matchKeys.scorecard('demo'),
            matchKeys.leaderboard('demo'),
            ['match', 'demo', 'predictions'],
          ]) queryClient.invalidateQueries({ queryKey: key })
        }
      },
      onChat: (frame) => {
        const next = updateMatchState((current) => applyChatFrame(current, frame))
        if (next.resyncRequired) void recover()
      },
      onCommentary: (frame) =>
        updateMatchState((current) => applyCommentaryFrame(current, frame)),
      onResync: () => { void recover() },
      onError: (frame) => {
        if (frame.code === 'INVALID_SERVER_FRAME') {
          void recover()
          return
        }
        setError(frame.message ?? frame.code)
      },
      onState: (state) => {
        setConnection(state)
        if (state === 'connected') setError(null)
      },
    })
    socketRef.current = socket

    return () => {
      active = false
      socket.close()
      socketRef.current = null
      recoverRef.current = null
    }
  }, [snapshotQuery.isSuccess, queryClient, socketAttempt])

  useEffect(() => {
    if (!snapshotQuery.data) return
    const next = applyCurrentScoreSnapshot(matchStateRef.current, snapshotQuery.data)
    if (next !== matchStateRef.current) {
      matchStateRef.current = next
      setMatchState(next)
    }
  }, [snapshotQuery.data, snapshotQuery.dataUpdatedAt])

  const score = matchState.score
  const overs = score
    ? `${Math.floor(score.legalBalls / 6)}.${score.legalBalls % 6}`
    : '0.0'
  const cycle = matchMetadata?.cycle ?? null
  const homeTeam = cycle?.homeTeam ?? null
  const awayTeam = cycle?.awayTeam ?? null
  const scoreboardStatus = cycle?.status || score?.status || null
  const status = matchState.resyncRequired
    ? 'resync_required'
    : connection
  const deliveries = mergeDeliveryFeed(deliveryHistory, matchState.feed)
  const oldestHistorySequence = deliveryHistory.at(-1)?.seq
  const selectedInnings =
    scorecard?.innings?.find(
      (innings) => innings.inningsId === selectedInningsId,
    ) ?? scorecard?.innings?.[0] ?? null

  async function loadMoreDeliveries() {
    if (historyLoadingMore) return
    if (!oldestHistorySequence) return
    setHistoryLoadingMore(true)
    setHistoryError(null)
    try {
      const result = await getDeliveriesBefore('demo', oldestHistorySequence)
      const records = result?.deliveries ?? []
      setHistoryHasMore(records.length === 20)
      setDeliveryHistory((current) => {
        const sequences = new Set(current.map((delivery) => delivery.seq))
        const additions = records.filter(
          (delivery) => !sequences.has(delivery.seq),
        )
        return [...current, ...additions]
      })
    } catch (fetchError) {
      setHistoryError(fetchError.message)
    } finally {
      setHistoryLoadingMore(false)
    }
  }

  async function handleLogin(event) {
    event.preventDefault()
    setLoginPending(true)
    setLoginError(null)
    try {
      const result = await login(loginEmail, loginPassword)
      window.localStorage.setItem('krikbuzz-live:auth-token', result.token)
      window.localStorage.setItem(
        'krikbuzz-live:auth-user',
        JSON.stringify(result.user),
      )
      setAuthToken(result.token)
      setAuthUser(result.user)
      setLoginPassword('')
    } catch (fetchError) {
      setLoginError(fetchError.message)
    } finally {
      setLoginPending(false)
    }
  }

  async function handleSignup(event) {
    event.preventDefault()
    setLoginPending(true)
    setLoginError(null)
    try {
      await signup(signupName, loginEmail, loginPassword)
      const result = await login(loginEmail, loginPassword)
      window.localStorage.setItem('krikbuzz-live:auth-token', result.token)
      window.localStorage.setItem(
        'krikbuzz-live:auth-user',
        JSON.stringify(result.user),
      )
      setAuthToken(result.token)
      setAuthUser(result.user)
      setSignupName('')
      setLoginPassword('')
    } catch (fetchError) {
      setLoginError(fetchError.message)
    } finally {
      setLoginPending(false)
    }
  }

  function changeAuthMode(mode) {
    setAuthMode(mode)
    setLoginError(null)
  }

  function handleLogout() {
    window.localStorage.removeItem('krikbuzz-live:auth-token')
    window.localStorage.removeItem('krikbuzz-live:auth-user')
    setAuthToken(null)
    setAuthUser(null)
    queryClient.removeQueries({ queryKey: ['match', 'demo', 'predictions'] })
  }

  async function submitPrediction(event) {
    event.preventDefault()
    if (!selectedBucket || predictionPending || predictionQuery.isFetching || predictionQuery.isError || !predictionState) return
    setPredictionPending(true)
    setPredictionError(null)
    try {
      await postPrediction('demo', authToken, selectedBucket)
      await predictionQuery.refetch()
    } catch (fetchError) {
      setPredictionError(fetchError.message)
      await predictionQuery.refetch()
    } finally {
      setPredictionPending(false)
    }
  }

  async function submitChat(event) {
    event.preventDefault()
    const content = chatMessage.trim()
    if (!authToken || !content || chatPending) return

    setChatPending(true)
    setChatError(null)
    try {
      await postChat('demo', authToken, content)
      setChatMessage('')
      await chatHistoryQuery.refetch()
    } catch (fetchError) {
      setChatError(fetchError.message)
    } finally {
      setChatPending(false)
    }
  }

  async function submitAsk(event) {
    event.preventDefault()
    const question = askQuestion.trim()
    if (!question || askPending) return

    setAskPending(true)
    setAskError(null)
    try {
      const result = await postQuestion('demo', question)
      setAskConversation((current) => [
        ...current,
        {
          question,
          answer: result.answer,
          grounded: result.grounded,
          limitation: result.limitation ?? null,
        },
      ])
      setAskQuestion('')
    } catch (fetchError) {
      setAskError(fetchError.message)
    } finally {
      setAskPending(false)
    }
  }

  return (
    <AppShell>
      <AppHeader
        title="Live match"
        status={status}
        statusLabel={status}
      >
        <AppNavigation
          items={[
            { href: '#match-summary', label: 'Summary' },
            { href: '#ball-feed', label: 'Ball feed' },
            { href: '#scorecard', label: 'Scorecard' },
            { href: '#predictions', label: 'Predictions' },
            { href: '#leaderboard', label: 'Leaderboard' },
            { href: '#fan-chat', label: 'Chat' },
            { href: '#commentary', label: 'Commentary' },
            { href: '#ask-match', label: 'Ask the match' },
          ]}
        />
      </AppHeader>

      <PageContainer className="match-view" id="main-content" tabIndex="-1">
        <header className="match-view__title">
          <h1>Live match</h1>
        </header>

        {error && (
          <ErrorState
            title="Live match unavailable"
            message={error}
            onRetry={async () => {
              if (recoverRef.current) {
                await recoverRef.current()
              } else {
                const result = await snapshotQuery.refetch()
                if (result.isSuccess && snapshotQuery.isSuccess) {
                  setSocketAttempt((attempt) => attempt + 1)
                }
              }
            }}
          />
        )}
        {connection === 'disconnected' && !error && (
          <ErrorState
            title="Connection lost"
            message="Live updates are paused."
            onRetry={() => socketRef.current?.retry()}
          />
        )}

        <Scoreboard
          snapshotQuery={snapshotQuery}
          connection={connection}
          score={score}
          homeTeam={homeTeam}
          awayTeam={awayTeam}
          scoreboardStatus={scoreboardStatus}
          overs={overs}
        />

        <ResponsiveGrid className="match-panels">
          <BallFeed
            historyLoading={historyLoading}
            deliveryHistoryError={deliveryHistoryError}
            historyError={historyError}
            loadMoreDeliveries={loadMoreDeliveries}
            deliveryQuery={deliveryQuery}
            deliveries={deliveries}
            matchState={matchState}
            historyHasMore={historyHasMore}
            deliveryHistoryExtra={deliveryHistoryExtra}
            historyLoadingMore={historyLoadingMore}
          />

          <Scorecard
            scorecard={scorecard}
            selectedInnings={selectedInnings}
            setSelectedInningsId={setSelectedInningsId}
            scorecardLoading={scorecardLoading}
            scorecardError={scorecardError}
            scorecardQuery={scorecardQuery}
          />

          <PredictionPanel
            authUser={authUser}
            handleLogout={handleLogout}
            authToken={authToken}
            handleLogin={handleLogin}
            handleSignup={handleSignup}
            authMode={authMode}
            changeAuthMode={changeAuthMode}
            signupName={signupName}
            setSignupName={setSignupName}
            loginError={loginError}
            loginEmail={loginEmail}
            setLoginEmail={setLoginEmail}
            loginPassword={loginPassword}
            setLoginPassword={setLoginPassword}
            loginPending={loginPending}
            predictionLoading={predictionLoading}
            predictionQuery={predictionQuery}
            predictionState={predictionState}
            predictionError={predictionError}
            submitPrediction={submitPrediction}
            selectedBucket={selectedBucket}
            setSelectedBucket={setSelectedBucket}
            predictionPending={predictionPending}
          />

          <Leaderboard
            leaderboard={leaderboard}
            leaderboardLoading={leaderboardLoading}
            leaderboardError={leaderboardError}
            leaderboardQuery={leaderboardQuery}
            authUser={authUser}
          />

          <ChatPanel
            chatError={chatError}
            authToken={authToken}
            submitChat={submitChat}
            chatMessage={chatMessage}
            setChatMessage={setChatMessage}
            chatPending={chatPending}
            chatHistoryQuery={chatHistoryQuery}
            chatMessages={chatMessages}
          />

          <CommentaryPanel
            matchState={matchState}
            deliveries={deliveries}
            historyLoading={historyLoading}
            deliveryHistoryError={deliveryHistoryError}
            historyError={historyError}
            deliveryQuery={deliveryQuery}
            historyHasMore={historyHasMore}
            deliveryHistoryExtra={deliveryHistoryExtra}
            historyLoadingMore={historyLoadingMore}
            loadMoreDeliveries={loadMoreDeliveries}
          />

          <AskMatch
            askError={askError}
            submitAsk={submitAsk}
            askQuestion={askQuestion}
            setAskQuestion={setAskQuestion}
            askPending={askPending}
            askConversation={askConversation}
          />
        </ResponsiveGrid>
      </PageContainer>
    </AppShell>
  )
}

function App() {
  const [route, setRoute] = useState(
    window.location.hash === '#/match/demo' ? 'match-centre' : 'dashboard',
  )

  useEffect(() => {
    const handleRouteChange = () => {
      setRoute(window.location.hash === '#/match/demo' ? 'match-centre' : 'dashboard')
    }
    window.addEventListener('hashchange', handleRouteChange)
    return () => window.removeEventListener('hashchange', handleRouteChange)
  }, [])

  return route === 'match-centre' ? <MatchCentre /> : <MatchDashboard />
}

export default App
