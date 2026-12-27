import { Card } from '../../components/responsive-layout.jsx'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui-states.jsx'

export default function ChatPanel({
  chatError,
  authToken,
  submitChat,
  chatMessage,
  setChatMessage,
  chatPending,
  chatHistoryQuery,
  chatMessages,
}) {
  return (
    <Card id="fan-chat">
      <h2>Fan chat</h2>
      {chatError && (
        <p role="alert" className="chat-card__error">{chatError}</p>
      )}
      {authToken ? (
        <form className="chat-composer" onSubmit={submitChat}>
          <label htmlFor="chat-message">Message</label>
          <textarea
            id="chat-message"
            value={chatMessage}
            onChange={(event) => setChatMessage(event.target.value)}
            maxLength={500}
            rows={3}
            placeholder="Join the conversation"
          />
          <div className="chat-composer__footer">
            <span>{chatMessage.length}/500</span>
            <button
              type="submit"
              disabled={!chatMessage.trim() || chatPending}
            >
              {chatPending ? 'Sending…' : 'Send'}
            </button>
          </div>
        </form>
      ) : (
        <p className="chat-card__signin">
          Sign in through the prediction panel to send chat messages.
        </p>
      )}
      {chatHistoryQuery.isPending ? (
        <LoadingState label="Loading chat…" compact />
      ) : chatHistoryQuery.isError && !chatHistoryQuery.data ? (
        <ErrorState
          title="Unable to load chat"
          message={chatHistoryQuery.error.message}
          onRetry={() => chatHistoryQuery.refetch()}
        />
      ) : chatMessages.length === 0 ? (
        <EmptyState
          title="No chat messages"
          message="Be the first fan to join the conversation."
        />
      ) : (
        <ol className="event-list">
          {chatMessages.map((item) => (
            <li key={item.eventId ?? `chat-${item.chatSeq}`}>
              <strong>{item.message.name || item.message.userId}</strong>
              <span>{item.message.content}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}
