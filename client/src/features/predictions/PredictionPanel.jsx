import { Card } from '../../components/responsive-layout.jsx'
import { ErrorState, LoadingState } from '../../components/ui-states.jsx'
import { useState } from 'react'

function bucketLabel(bucket) {
  return {
    ZERO_TO_FIVE: '0–5 runs',
    SIX_TO_TEN: '6–10 runs',
    ELEVEN_PLUS: '11+ runs',
  }[bucket] ?? bucket
}

export default function PredictionPanel({
  authUser,
  handleLogout,
  authToken,
  handleLogin,
  handleSignup,
  authMode,
  changeAuthMode,
  signupName,
  setSignupName,
  loginError,
  loginEmail,
  setLoginEmail,
  loginPassword,
  setLoginPassword,
  loginPending,
  predictionLoading,
  predictionQuery,
  predictionState,
  predictionError,
  submitPrediction,
  selectedBucket,
  setSelectedBucket,
  predictionPending,
}) {
  const [passwordVisible, setPasswordVisible] = useState(false)

  function togglePasswordVisibility() {
    setPasswordVisible((visible) => !visible)
  }

  return (
    <Card id="predictions" className="prediction-card">
      <div className="prediction-card__heading">
        <div>
          <h2>Over prediction</h2>
          {predictionState?.upcomingOver && (
            <span>Upcoming over {predictionState.upcomingOver}</span>
          )}
        </div>
        {authUser && (
          <button type="button" className="prediction-card__logout" onClick={handleLogout}>
            Sign out
          </button>
        )}
      </div>

      <section className="prediction-scoring" aria-labelledby="prediction-scoring-heading">
        <h3 id="prediction-scoring-heading">How prediction points work</h3>
        <p>Predict the total runs in an over: 0–5, 6–10, or 11+.</p>
        <ul>
          <li><strong>10 points:</strong> You choose the correct range.</li>
          <li><strong>3 points:</strong> Your range is next to the correct range.</li>
          <li><strong>0 points:</strong> Your range is two ranges away.</li>
        </ul>
        <p>For example, predicting 0–5 when 8 runs are scored earns 3 points.</p>
        <p>Your prediction is evaluated (scored) when the over or innings ends.</p>
      </section>

      {!authToken ? (
        <form
          className="prediction-login"
          onSubmit={authMode === 'signup' ? handleSignup : handleLogin}
        >
          <p>{authMode === 'signup' ? 'Create an account to submit a prediction.' : 'Sign in to submit a prediction.'}</p>
          {loginError && <p role="alert" className="prediction-card__error">{loginError}</p>}
          {authMode === 'signup' && (
            <label className="prediction-login__name">
              Name
              <input
                type="text"
                value={signupName}
                onChange={(event) => setSignupName(event.target.value)}
                autoComplete="name"
                maxLength={100}
                required
              />
            </label>
          )}
          <label>
            Email
            <input
              type="email"
              value={loginEmail}
              onChange={(event) => setLoginEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label>
            Password
            <div className="prediction-password-field">
              <input
                type={passwordVisible ? 'text' : 'password'}
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                required
              />
              <button
                type="button"
                className="prediction-password-toggle"
                onClick={togglePasswordVisibility}
                aria-label={passwordVisible ? 'Hide password' : 'Show password'}
                aria-pressed={passwordVisible}
                title={passwordVisible ? 'Hide password' : 'Show password'}
              >
                {passwordVisible ? (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 3l18 18M10.6 10.7a2 2 0 002.7 2.7M9.4 4.2A11.8 11.8 0 0112 4c5.5 0 9 4.8 9 8a8.7 8.7 0 01-2.1 3.9M6.2 6.3A9.5 9.5 0 003 12c0 3.2 3.5 8 9 8a9.8 9.8 0 004.1-.9" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M3 12c0-3.2 3.5-8 9-8s9 4.8 9 8-3.5 8-9 8-9-4.8-9-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                )}
              </button>
            </div>
          </label>
          <button type="submit" disabled={loginPending}>
            {loginPending
              ? (authMode === 'signup' ? 'Creating account…' : 'Signing in…')
              : (authMode === 'signup' ? 'Sign up' : 'Sign in')}
          </button>
          <div className="prediction-auth-actions" aria-label="Account options">
            {authMode === 'signup' ? (
              <>
                <span>Already have an account?</span>
                <button type="button" onClick={() => {
                  setPasswordVisible(false)
                  changeAuthMode('login')
                }}>
                  Sign in instead
                </button>
              </>
            ) : (
              <>
                <span>New here?</span>
                <button type="button" onClick={() => {
                  setPasswordVisible(false)
                  changeAuthMode('signup')
                }}>
                  Create account
                </button>
              </>
            )}
          </div>
        </form>
      ) : predictionLoading ? (
        <LoadingState label="Loading prediction state…" compact />
      ) : predictionQuery.isError && !predictionState ? (
        <ErrorState
          title="Unable to load prediction state"
          message={predictionQuery.error.message}
          onRetry={() => predictionQuery.refetch()}
        />
      ) : (
        <>
          {predictionQuery.isError && (
            <ErrorState
              title="Unable to refresh prediction state"
              message={predictionQuery.error.message}
              onRetry={() => predictionQuery.refetch()}
            />
          )}
          {predictionError && (
            <p role="alert" className="prediction-card__error">{predictionError}</p>
          )}
          {predictionState?.previousPrediction && (
            <div className="prediction-result" aria-live="polite">
              <strong>
                Over {predictionState.previousPrediction.overNumber}: {bucketLabel(predictionState.previousPrediction.bucket)}
              </strong>
              <span>
                {predictionState.previousPrediction.evaluatedAt
                  ? `Evaluated result: ${predictionState.previousPrediction.points} points`
                  : 'Waiting for the server to evaluate this over.'}
              </span>
            </div>
          )}
          {predictionState?.prediction ? (
            <div className="prediction-result" aria-live="polite">
              <strong>
                Your prediction: {bucketLabel(predictionState.prediction.bucket)}
              </strong>
              {predictionState.prediction.evaluatedAt ? (
                <span>
                  Evaluated result: {predictionState.prediction.points} points
                </span>
              ) : (
                <span>Waiting for the server to evaluate this over.</span>
              )}
            </div>
          ) : (
            <form className="prediction-buckets" onSubmit={submitPrediction}>
              <fieldset disabled={predictionState?.locked || predictionPending || predictionQuery.isFetching || predictionQuery.isError}>
                <legend>Choose runs for the upcoming over</legend>
                {[
                  ['ZERO_TO_FIVE', '0–5 runs'],
                  ['SIX_TO_TEN', '6–10 runs'],
                  ['ELEVEN_PLUS', '11+ runs'],
                ].map(([bucket, label]) => (
                  <label key={bucket}>
                    <input
                      type="radio"
                      name="prediction-bucket"
                      value={bucket}
                      checked={selectedBucket === bucket}
                      onChange={() => setSelectedBucket(bucket)}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
              {predictionState?.locked ? (
                <p className="prediction-card__locked" role="status">
                  This over is locked. Predictions cannot be changed or added now.
                </p>
              ) : (
                <button
                  type="submit"
                  disabled={!selectedBucket || predictionPending || predictionQuery.isFetching || predictionQuery.isError}
                >
                  {predictionPending ? 'Submitting…' : 'Submit prediction'}
                </button>
              )}
            </form>
          )}
        </>
      )}
    </Card>
  )
}
