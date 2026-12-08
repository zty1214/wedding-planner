type Occupant = { id: string; seatIndex: number | null }

// The destination is the final zero-based seat after removing the dragged row.
export function insertedSeats(occupants: Occupant[], source: number, destination: number) {
  const changes = new Map<string, number>()
  for (const { id, seatIndex } of occupants) {
    if (seatIndex === null || source === destination) continue
    if (seatIndex === source) changes.set(id, destination)
    else if (source < seatIndex && seatIndex <= destination) changes.set(id, seatIndex - 1)
    else if (destination <= seatIndex && seatIndex < source) changes.set(id, seatIndex + 1)
  }
  return changes
}

export function resizedSeats(occupants: Occupant[], capacity: number) {
  const ordered = [...occupants].sort((a, b) => (a.seatIndex ?? 0) - (b.seatIndex ?? 0))
  const changes = new Map<string, number | null>()
  let next = capacity
  for (let i = ordered.length - 1; i >= 0; i--) {
    const guest = ordered[i]
    if (i >= capacity) changes.set(guest.id, null)
    else {
      next = Math.min(guest.seatIndex ?? i, next - 1)
      if (guest.seatIndex !== next) changes.set(guest.id, next)
    }
  }
  return changes
}
