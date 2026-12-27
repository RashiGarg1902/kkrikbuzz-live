export default function OverNavigation({ overs, currentIndex, setSelectedSequence }) {
  return (
    <div className="ball-feed__navigation">
      <button
        type="button"
        className="ball-feed__load-more"
        disabled={currentIndex <= 0}
        onClick={() => setSelectedSequence(overs[currentIndex - 1][0].seq)}
      >
        Previous over
      </button>
      <span>Over {overs[currentIndex][0].overNumber}</span>
      <button
        type="button"
        className="ball-feed__load-more"
        disabled={currentIndex >= overs.length - 1}
        onClick={() => setSelectedSequence(
          currentIndex + 1 === overs.length - 1 ? null : overs[currentIndex + 1][0].seq,
        )}
      >
        Next over
      </button>
    </div>
  )
}
