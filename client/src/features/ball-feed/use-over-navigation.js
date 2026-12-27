import { useState } from 'react'
import { groupDeliveriesByOver } from './merge-deliveries.js'

export function useOverNavigation(deliveries) {
  const [selectedSequence, setSelectedSequence] = useState(null)
  const overs = groupDeliveriesByOver(deliveries)
  const selectedIndex = selectedSequence === null
    ? overs.length - 1
    : overs.findIndex((over) => over.some((delivery) => delivery.seq === selectedSequence))
  const currentIndex = selectedIndex < 0 ? overs.length - 1 : selectedIndex

  return {
    overs,
    currentIndex,
    visibleDeliveries: overs[currentIndex] ?? [],
    setSelectedSequence,
  }
}
