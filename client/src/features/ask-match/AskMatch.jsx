import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, LoadingState } from '../../components/ui-states.jsx'

export default function AskMatch({
  askError,
  submitAsk,
  askQuestion,
  setAskQuestion,
  askPending,
  askConversation,
}) {
  return (
    <Card id="ask-match" className="ask-card commentary-card">
      <div className="ask-card__heading">
        <div>
          <h2>Ask the match</h2>
          <span>Answers are limited to current backend match facts.</span>
        </div>
      </div>

      {askError && (
        <p role="alert" className="ask-card__error">{askError}</p>
      )}

      <form className="ask-composer" onSubmit={submitAsk}>
        <label htmlFor="ask-question">Question</label>
        <textarea
          id="ask-question"
          value={askQuestion}
          onChange={(event) => setAskQuestion(event.target.value)}
          maxLength={500}
          rows={3}
          placeholder="What is the current score?"
        />
        <div className="ask-composer__footer">
          <span>{askQuestion.length}/500</span>
          <button type="submit" disabled={!askQuestion.trim() || askPending}>
            {askPending ? 'Asking…' : 'Ask'}
          </button>
        </div>
      </form>

      {askPending && (
        <LoadingState label="Generating a grounded answer…" compact />
      )}

      {askConversation.length > 0 ? (
        <ol className="ask-conversation" aria-live="polite">
          {askConversation.map((item, index) => (
            <li key={`${item.question}-${index}`}>
              <div className="ask-conversation__question">
                <strong>You</strong>
                <p>{item.question}</p>
              </div>
              <div className="ask-conversation__answer">
                <strong>Match</strong>
                <p>{item.answer}</p>
                {!item.grounded && (
                  <span className="ask-card__limitation">
                    {item.limitation === 'UNSUPPORTED_QUESTION'
                      ? 'Unsupported question'
                      : 'Unavailable match facts'}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : !askPending ? (
        <EmptyState
          title="No questions yet"
          message="Ask about teams, score, target, innings, cycle or match status."
        />
      ) : null}
    </Card>
  )
}
