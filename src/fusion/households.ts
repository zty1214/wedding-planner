import type { Guest } from '../types/index.ts'
import type { Core, CoreGuest } from './core.ts'
import { CommandError } from './protocol.ts'

export function householdMembers(core: Core, id: string) {
  return Object.values(core.guests).filter(guest => guest.household?.id === id)
}

type NamedMember = Pick<CoreGuest, 'name' | 'household'>

export function memberNumber(guest: NamedMember) {
  const base = guest.household?.name
  if (!base || !guest.name.startsWith(base)) return null
  const suffix = guest.name.slice(base.length)
  return /^[1-9]\d*$/.test(suffix) ? Number(suffix) : null
}

export function orderedHouseholdMembers<T extends NamedMember>(members: T[]) {
  if (members.some(g => memberNumber(g) === null)) return members
  return [...members].sort((a, b) => memberNumber(a)! - memberNumber(b)!)
}

export function singleMemberName(guest: NamedMember) {
  return guest.household && memberNumber(guest) !== null ? guest.household.name : guest.name
}

/** Older snapshots can contain a lone automatically numbered member. */
export function guestViews(core: Core): Guest[] {
  const counts = new Map<string, number>()
  for (const { household } of Object.values(core.guests)) {
    if (household) counts.set(household.id, (counts.get(household.id) ?? 0) + 1)
  }
  return core.guestOrder.map(id => {
    const g = core.guests[id]
    const name = g.household && counts.get(g.household.id) === 1 ? singleMemberName(g) : g.name
    return { ...g, name, stayDates: g.roomId ? g.stayDates : [],
      status: g.attendance === 'confirmed' ? 'confirmed' : g.tableId ? 'assigned' : 'unassigned' }
  })
}

/** Imported households may have their numbered members in a different roster order. */
export function renumberAfterRemoval(members: CoreGuest[], removed: CoreGuest) {
  const base = removed.household!.name
  const remaining = members.filter(g => g.id !== removed.id)
  const numbered = remaining.flatMap(g => {
    const ordinal = memberNumber(g)
    return ordinal === null ? [] : [{ guest: g, ordinal }]
  }).sort((a, b) => a.ordinal - b.ordinal)
  return numbered.flatMap(({ guest }, index) => {
    const name = remaining.length === 1 ? base : base + (index + 1)
    return guest.name === name ? [] : [{ guest, name }]
  })
}

/** Bind a bulk edit to the complete group the caller saw. */
export function checkedHouseholdMembers(core: Core, id: string, revisions: Record<string, number>) {
  const members = householdMembers(core, id)
  if (!members.length || Object.keys(revisions).length !== members.length
    || members.some(guest => revisions[`guest:${guest.id}`] !== guest.revision)) throw new CommandError('CONFLICT')
  return members
}

export function newGuest(id: string, name: string, group: string): CoreGuest {
  return {
    id, name, group, revision: 0, phone: '', notes: '', side: 'unset', attendance: 'pending',
    tableId: null, seatIndex: null, roomId: null, stayNeed: 'pending', stayDates: [],
  }
}

export function adjacentEmptySeats(core: Core, anchor: CoreGuest, count: number): number[] {
  if (anchor.tableId === null || anchor.seatIndex === null || count === 0) return []
  const table = core.tables[anchor.tableId]
  const blocked = new Set(Object.values(core.guests).filter(g => g.tableId === table.id).map(g => g.seatIndex))
  const seats: number[] = []
  let clockwise = true, counterclockwise = true
  for (let distance = 1; distance < table.seats && seats.length < count && (clockwise || counterclockwise); distance++) {
    const right = (anchor.seatIndex + distance) % table.seats
    const left = (anchor.seatIndex - distance + table.seats) % table.seats
    if (clockwise && blocked.has(right)) clockwise = false
    if (counterclockwise && blocked.has(left)) counterclockwise = false
    if (clockwise) { seats.push(right); blocked.add(right) }
    if (counterclockwise && seats.length < count && !blocked.has(left)) { seats.push(left); blocked.add(left) }
  }
  return seats
}
