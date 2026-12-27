const STATUS_LABELS = {
  DISMISSED: 'Out',
  NOT_OUT: 'Not out',
  LIVE: 'In progress',
  NOT_STARTED: 'Not started',
  COMPLETED: 'Finished',
  ABANDONED: 'Abandoned',
}

export function scorecardStatusLabel(status) {
  return STATUS_LABELS[status] ?? status.replaceAll('_', ' ').toLowerCase()
}
