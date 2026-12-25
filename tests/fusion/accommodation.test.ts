import { hotelReports } from '../../src/utils/hotelGuestList.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as XLSX from 'xlsx'
import { accommodationNight, accommodationTodos, roomOccupancy } from '../../src/utils/accommodation.ts'
import { buildRoomWorkbook } from '../../src/utils/exportRooms.ts'
import type { Guest, Room } from '../../src/types/index.ts'
const dates = ['2027-01-01', '2027-01-02']
const room: Room = { id: 'r', type: '标间', label: '101' }
function guest(id: string, stayDates: string[], patch: Partial<Guest> = {}): Guest {
  return { id, name: id, group: '', status: 'unassigned', tableId: null, seatIndex: null, roomId: 'r', stayNeed: 'needed', stayDates, ...patch }
}
test('room warnings use per-night occupancy, not total assigned people; undated guests stay visible', () => {
  const people = [guest('小明', [dates[0]]), guest('小明 2', [dates[1]]), guest('朋友', dates), guest('晚次待定', [])]
  const occupancy = roomOccupancy(room, people, dates)
  assert.equal(occupancy.assigned.length, 4); assert.equal(occupancy.peak, 2)
  assert.deepEqual(occupancy.over, []); assert.equal(occupancy.undated.length, 1)
  const over = roomOccupancy(room, [...people, guest('同晚第三人', [dates[1]])], dates)
  assert.deepEqual(over.over, [{ date: dates[1], people: 3 }])
  assert.deepEqual(roomOccupancy(room, people, []).nights, [])
})
test('lodging todos separate need, room and dates independently from attendance', () => {
  const people = [guest('需分房', [], { roomId: null, attendance: 'declined' }),
    guest('待确认', [], { roomId: null, stayNeed: 'pending', status: 'confirmed' }),
    guest('不需要', [], { roomId: null, stayNeed: 'not_needed', status: 'confirmed' }),
    guest('需选晚次', []), guest('完整', dates)]
  const todo = accommodationTodos(people)
  assert.deepEqual(todo.needsRoom.map(g => g.id), ['需分房'])
  assert.deepEqual(todo.needsDecision.map(g => g.id), ['待确认'])
  assert.deepEqual(todo.needsDates.map(g => g.id), ['需选晚次'])
})
test('night statistics and exported matrices agree for staggered arrivals and partial nights', () => {
  const people = [guest('小明', dates), guest('小明 2', [dates[1]]), guest('待定', []), guest('无房', dates, { roomId: null })]
  assert.deepEqual(accommodationNight([room], people, dates[0]), { king: 0, twin: 1, suite: 0, family: 0, familyFour: 0, total: 1, people: 1, checkIn: 1 })
  assert.deepEqual(accommodationNight([room], people, dates[1]), { king: 0, twin: 1, suite: 0, family: 0, familyFour: 0, total: 1, people: 2, checkIn: 1 })
  const bytes = XLSX.write(buildRoomWorkbook([room], people, dates), { type: 'buffer', bookType: 'xlsx' })
  const wb = XLSX.read(bytes, { type: 'buffer' })
  assert.deepEqual(wb.SheetNames, ['住宿明细', '每晚用房'])
  const detail = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['住宿明细'], { header: 1 })
  assert.deepEqual(detail[0], ['房间号', '房型', '1.1', '1.2', '备注'])
  assert.equal(detail[1][2], '小明'); assert.equal(detail[1][3], '小明、小明 2')
  const summary = XLSX.utils.sheet_to_json(wb.Sheets['每晚用房'])
  assert.deepEqual(summary, [
    { 日期: '1.1', 大床房: 0, 标间: 1, 合计用房: 1, 当晚入住人数: 1 },
    { 日期: '1.2', 大床房: 0, 标间: 1, 合计用房: 1, 当晚入住人数: 2 },
  ])
})

test('cross-year room exports keep identically numbered days in separate columns', () => {
  const nights = ['2026-01-01', '2027-01-01']
  const bytes = XLSX.write(buildRoomWorkbook([room], [guest('去年', [nights[0]]), guest('今年', [nights[1]])], nights), { type: 'buffer', bookType: 'xlsx' })
  const wb = XLSX.read(bytes, { type: 'buffer' })
  const matrix = XLSX.utils.sheet_to_json<string[]>(wb.Sheets['住宿明细'], { header: 1 })
  assert.deepEqual(matrix[0], ['房间号', '房型', ...nights, '备注'])
  assert.equal(matrix[1][2], '去年'); assert.equal(matrix[1][3], '今年')
  assert.deepEqual(XLSX.utils.sheet_to_json<{ 日期: string }>(wb.Sheets['每晚用房']).map(row => row.日期), nights)
})

test('hotel guest list groups identical periods, separates rooms and excludes private details and undated stays', () => {
  const nights = ['2027-02-27', '2027-02-28']
  const rooms: Room[] = [room, { id: 'k', label: '内部编号', type: '大床房', notes: '备注' }, { id: 'f', type: '亲子房', label: '亲子房1', familyBeds: 'mixed' }]
  const people = [guest('甲', nights, { phone: '01234' }), guest('乙', nights), guest('丙', nights, { roomId: 'k' }),
    guest('丁', [nights[0]], { roomId: 'f' }), guest('戊', [nights[1]], { roomId: 'f' }), guest('待定', [])]
  assert.equal(hotelReports(rooms, people, nights).guestList, [
    '住宿安排', '', '2月27日、2月28日 住两晚',
    '甲、乙（标间）；丙（大床）；丁（2.28 退房）、戊（2.28 入住）（亲子房 · 1.35m + 1.8m）',
  ].join('\n'))
  assert.equal(hotelReports(rooms, [guest('待定', [])], nights).guestList, '')
})

test('hotel list splits gaps and room transfers but preserves partial roommate overlap, including year boundaries', () => {
  const [a, b, c, d] = ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-03']
  const rooms: Room[] = [room, { id: 's', type: '套房', label: '套房1' }]
  const people = [guest('甲', [a, b], { additionalRoomStays: [{ roomId: 's', dates: [c, d] }] }), guest('乙', [b])]
  assert.equal(hotelReports(rooms, people, [a, b, c, d]).guestList, [
    '住宿安排', '', '2026年12月30日、2026年12月31日 住两晚', '甲、乙（12.31 入住）（标间）',
    '', '2027年1月1日 住一晚', '甲（套房）', '', '2027年1月3日 住一晚', '甲（套房）',
  ].join('\n'))
})

test('one three-night twin booking includes a second guest arriving on New Year’s Day', () => {
  const nights = ['2026-12-31', '2027-01-01', '2027-01-02']
  const people = [guest('乙', nights.slice(1)), guest('甲', nights)]
  assert.equal(hotelReports([room], people, nights).guestList, [
    '住宿安排', '', '2026年12月31日–2027年1月2日 住三晚', '甲、乙（1.1 入住）（标间）',
  ].join('\n'))
})

test('a gap for one person is marked without splitting the occupied room or merging namesakes', () => {
  const [a, b, c] = ['2027-01-01', '2027-01-02', '2027-01-03']
  const people = [guest('a', [a, c], { name: '同名' }), guest('b', [b], { name: '同名' })]
  assert.equal(hotelReports([room], people, [a, b, c]).guestList, [
    '住宿安排', '', '1月1日–1月3日 住三晚', '同名（仅住 1.1、1.3）、同名（1.2 入住，1.3 退房）（标间）',
  ].join('\n'))
})

test('hotel totals count each continuous room once, splitting empty nights and distinguishing family beds', () => {
  const [a, b, c, d] = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04']
  const rooms: Room[] = [room, { ...room, id: 'r2' }, { ...room, id: 'f', type: '亲子房' },
    { ...room, id: 'f4', type: '亲子房', familyBeds: 'double' }, { ...room, id: 's', type: '套房' }]
  const people = [guest('甲', [a, b, d]), guest('乙', [b]), guest('丙', [a, b], { roomId: 'r2' }),
    guest('丁', [c], { roomId: 'f' }), guest('戊', [c], { roomId: 'f4' }),
    guest('己', [b, c, d], { roomId: 's' }), guest('待定', []), guest('未分房', [a], { roomId: null })]
  assert.equal(hotelReports(rooms, people, [d, c, b, a]).report, [
    '【连住】', '1月1日、1月2日（2晚） 共 2 间', '标间 2 间', '',
    '1月2日–1月4日（3晚） 共 1 间', '套房 1 间', '',
    '【单晚】', '1月3日 共 2 间', '亲子房（1.35m + 1.8m） 1 间，亲子房（两张 1.5m） 1 间', '',
    '1月4日 共 1 间', '标间 1 间',
  ].join('\n'))
  assert.equal(hotelReports(rooms, people, []).report, '')
})
