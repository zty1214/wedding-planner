import { guestStays } from '../fusion/guestStays.ts'
import { FAMILY_BEDS, type Guest, type Room } from '../types/index.ts'
import { formatNightCN } from './date.ts'

function hotelRoomType(room: Room) {
  if (room.type === '大床房') return '大床'
  if (room.type === '亲子房') return '亲子房 · ' + FAMILY_BEDS[room.familyBeds ?? 'mixed']
  return room.type
}

/** Each entry represents one room with the same occupants for consecutive nights. */
export function hotelGuestList(rooms: Room[], guests: Guest[], dates: string[]) {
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

  const groups = new Map<string, string[]>()
  for (const room of rooms) {
    const nights = byRoom.get(room.id)
    if (!nights) continue
    const ordered = [...nights.keys()].sort()
    for (let start = 0; start < ordered.length;) {
      const people = nights.get(ordered[start])!
      let end = start + 1
      while (end < ordered.length && Date.parse(ordered[end]) - Date.parse(ordered[end - 1]) === 86400000) {
        const next = nights.get(ordered[end])!
        if (next.length !== people.length || next.some((g, i) => g.id !== people[i].id)) break
        end++
      }
      const key = ordered.slice(start, end).join(',')
      const entries = groups.get(key) ?? []
      entries.push(people.map(g => g.name).join('、') + '（' + hotelRoomType(room) + '）')
      groups.set(key, entries)
      start = end
    }
  }
  if (!groups.size) return ''
  const keys = [...groups.keys()].sort()
  const crossYear = keys.some(key => key.split(',').some(day => day.slice(0, 4) !== keys[0].slice(0, 4)))
  const format = (date: string) => (crossYear ? date.slice(0, 4) + '年' : '') + formatNightCN(date)
  const sections = keys.map(key => {
    const days = key.split(',')
    const count = ['', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'][days.length] ?? days.length
    return days.map(format).join('、') + ' 住' + count + '晚\n' + groups.get(key)!.join('；')
  })
  return '住宿安排\n\n' + sections.join('\n\n')
}
