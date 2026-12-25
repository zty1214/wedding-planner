import { guestStays } from '../fusion/guestStays.ts'
import { FAMILY_BEDS, type Guest, type Room } from '../types/index.ts'
import { formatNight, formatNightCN } from './date.ts'

function hotelRoomType(room: Room) {
  if (room.type === '大床房') return '大床'
  if (room.type === '亲子房') return '亲子房 · ' + FAMILY_BEDS[room.familyBeds ?? 'mixed']
  return room.type
}

// A room stays booked across arrivals and departures. Only an empty night breaks the booking.
function roomGuests(days: string[], nights: Map<string, Guest[]>) {
  const occupants = new Map<string, { name: string; indices: number[] }>()
  days.forEach((day, index) => {
    for (const guest of nights.get(day)!) {
      const person = occupants.get(guest.id) ?? { name: guest.name, indices: [] }
      person.indices.push(index)
      occupants.set(guest.id, person)
    }
  })
  return [...occupants.values()].map(({ name, indices }) => {
    if (indices.length === days.length) return name
    const first = indices[0], last = indices[indices.length - 1]
    if (last - first + 1 !== indices.length) {
      return `${name}（仅住 ${indices.map(i => formatNight(days[i])).join('、')}）`
    }
    const notes = []
    if (first > 0) notes.push(formatNight(days[first]) + ' 入住')
    // The following night is the checkout date for a guest leaving before the room is vacated.
    if (last < days.length - 1) notes.push(formatNight(days[last + 1]) + ' 退房')
    return `${name}（${notes.join('，')}）`
  }).join('、')
}

function roomBreakdown(rooms: Room[]) {
  const counts = new Map<string, number>()
  for (const room of rooms) {
    const label = room.type === '亲子房' ? '亲子房（' + FAMILY_BEDS[room.familyBeds ?? 'mixed'] + '）' : room.type
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b, 'zh-CN'))
    .map(([type, count]) => type + ' ' + count + ' 间').join('，')
}

export function hotelReports(rooms: Room[], guests: Guest[], dates: string[]) {
  const configured = new Set(dates)
  const byRoom = new Map<string, Map<string, Guest[]>>()
  for (const guest of guests) {
    for (const stay of guestStays(guest)) {
      const nights = byRoom.get(stay.roomId) ?? new Map<string, Guest[]>()
      for (const date of stay.dates) {
        if (!configured.has(date)) continue
        const people = nights.get(date) ?? []
        people.push(guest)
        nights.set(date, people)
      }
      byRoom.set(stay.roomId, nights)
    }
  }

  const groups = new Map<string, { rooms: Room[]; entries: string[] }>()
  for (const room of rooms) {
    const nights = byRoom.get(room.id)
    if (!nights) continue
    const ordered = [...nights.keys()].sort()
    for (let start = 0; start < ordered.length;) {
      let end = start + 1
      while (end < ordered.length && Date.parse(ordered[end]) - Date.parse(ordered[end - 1]) === 86400000) end++
      const days = ordered.slice(start, end)
      const key = days.join(',')
      const group = groups.get(key) ?? { rooms: [], entries: [] }
      group.rooms.push(room)
      group.entries.push(roomGuests(days, nights) + '（' + hotelRoomType(room) + '）')
      groups.set(key, group)
      start = end
    }
  }
  if (!groups.size) return { guestList: '', report: '' }
  const keys = [...groups.keys()].sort()
  const crossYear = keys.some(key => key.split(',').some(day => day.slice(0, 4) !== keys[0].slice(0, 4)))
  const format = (date: string) => (crossYear ? date.slice(0, 4) + '年' : '') + formatNightCN(date)
  const continuous: string[] = []
  const single: string[] = []
  const sections = keys.map(key => {
    const days = key.split(',')
    const count = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'][days.length] ?? days.length
    const period = days.length > 2 ? format(days[0]) + '–' + format(days[days.length - 1]) : days.map(format).join('、')
    const { rooms: booked, entries } = groups.get(key)!
    const summary = period + (days.length > 1 ? '（' + days.length + '晚）' : '') + ' 共 ' + booked.length + ' 间\n' + roomBreakdown(booked)
    if (days.length > 1) continuous.push(summary)
    else single.push(summary)
    return period + ' 住' + count + '晚\n' + entries.join('；')
  })
  const report: string[] = []
  if (continuous.length) report.push('【连住】\n' + continuous.join('\n\n'))
  if (single.length) report.push('【单晚】\n' + single.join('\n\n'))
  return { guestList: '住宿安排\n\n' + sections.join('\n\n'), report: report.join('\n\n') }
}
