import { roomOccupancy } from '../../src/utils/accommodation.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import * as XLSX from 'xlsx'
import { commandService, hashSecret } from '../../server/fusion/commandService.ts'
import { coreHandlers } from '../../server/fusion/coreHandlers.ts'
import { emptyCore } from '../../src/fusion/core.ts'
import type { Core } from '../../src/fusion/core.ts'
import { newGuest, guestViews } from '../../src/fusion/households.ts'
import { balance, dueReminder, initialBudget, linkedQuantities, parsePrice, payerTotals, summary } from '../../src/fusion/budget.ts'
import { budgetWorkbook } from '../../src/fusion/budgetWorkbook.ts'
import { buildRoomWorkbook } from '../../src/utils/exportRooms.ts'
import { roomViews } from '../../src/fusion/roomNights.ts'
import type { Command, Json } from '../../src/fusion/protocol.ts'
import { MemoryStore } from './memoryStore.ts'

const fields = { id: 'a', categoryId: 'default-0', name: '婚宴', price: 10001, quantity: 2, unit: '桌', source: 'tables' as const,
  due: '2027-01-03', vendor: '酒店', notes: '' }
const payment = { id: 'p', date: '2026-12-01', amount: 30000, refund: false, payer: '新郎', note: '定金' }
const item = { ...fields, revision: 0, payments: [payment] }

test('money, partial payments and refundable balances never offset another expense', () => {
  assert.equal(parsePrice('0.29'), 29)
  assert.equal(parsePrice('0'), 0)
  assert.equal(parsePrice(''), null)
  assert.ok(Number.isNaN(parsePrice('12.349')))
  const pending = { ...item, price: null, payments: [{ ...payment, amount: 1000 }] }
  const unpaid = { ...item, payments: [] }
  const paid = { ...item, payments: [payment, { ...payment, refund: true, amount: 100 }] }
  assert.deepEqual(summary([paid, pending, unpaid]), { total: 40004, paid: 30900, unpaid: 20002, refund: 9898, pending: 1 })
  assert.deepEqual(payerTotals([paid, pending, unpaid]), [['新郎', 30900]])
  assert.equal(dueReminder(paid, '2027-01-04'), '')
  assert.equal(dueReminder(unpaid, '2026-12-26'), '')
  assert.equal(dueReminder(unpaid, '2026-12-27'), '7 天后到期')
  assert.equal(dueReminder(unpaid, '2027-01-04'), '已逾期 1 天')
  assert.equal(dueReminder(unpaid, '2027-01-03'), '今天到期')
  const book = budgetWorkbook({ ...initialBudget(), items: [paid] })
  assert.deepEqual(book.SheetNames, ['分类汇总', '费用明细', '付款流水', '付款人汇总'])
  assert.equal(book.Sheets['费用明细'].C2.v, 200.02)
  assert.equal(book.Sheets['付款人汇总'].B2.v, 299)
})

test('linked counts use confirmed households, room nights, and one free twin without changing agreed quantities', () => {
  const c = emptyCore()
  c.config.stayDates = ['2027-01-01', '2027-01-02']
  c.config.twinGiftDate = '2027-01-01'
  c.roomOrder = ['r', 'f']
  c.rooms.r = { id: 'r', label: '标间1', type: '标间', notes: '', revision: 0 }
  c.rooms.f = { id: 'f', label: '亲子房1', type: '亲子房', notes: '', revision: 0 }
  c.guestOrder = ['a', 'b', 'c', 'd']
  for (const id of ['a', 'b']) c.guests[id] = { ...newGuest(id, id, ''), attendance: 'confirmed', household: { id: 'h', name: '一家' },
    stayNeed: 'needed', roomId: 'f', stayDates: ['2027-01-02'], additionalRoomStays: [{ roomId: 'r', dates: ['2027-01-01'] }] }
  c.guests.c = newGuest('c', '丙', '')
  c.guests.d = { ...newGuest('d', '丁', ''), attendance: 'declined' }
  c.budget = { ...initialBudget(), items: [item] }
  assert.deepEqual(linkedQuantities(c), { tables: 0, confirmed: 2, expected: 3, households: 1, family: 1, familyThree: 1, familyFour: 0, twin: 0, suite: 0, king: 0 })
  assert.equal(balance(c.budget.items[0]).total, 20002)
  const workbook = buildRoomWorkbook(roomViews(c), guestViews(c), c.config.stayDates, true)
  const rows = XLSX.utils.sheet_to_json<Record<string, number>>(workbook.Sheets['每晚用房'])
  assert.deepEqual(rows.map(r => [r.亲子房, r.合计用房]), [[0, 1], [1, 1]])
})

test('collaborative expense updates check revisions and reject malformed money, duplicate payment or refund above paid', async () => {
  const store = new MemoryStore()
  store.seed('project', { collaborationHash: hashSecret('collab'), managementHash: hashSecret('manager') },
    { dataEpoch: 'first', snapshotRevision: 0, data: emptyCore() })
  const service = commandService(store, coreHandlers())
  const command = (type: string, payload: Json, expectedRevisions: Record<string, number> = {}): Command => ({
    type, payload, expectedRevisions, projectId: 'project', dataEpoch: 'first', commandVersion: 1, operationId: randomUUID(),
  })
  const execute = (c: Command) => service.execute(c, 'collab')
  for (const price of [0.3, -1, Number.MAX_SAFE_INTEGER]) await assert.rejects(execute(command('budget.add', { ...fields, price })), { code: 'INVALID_INPUT' })
  await execute(command('budget.add', fields))
  const pay = command('budget.payment', { id: 'a', payment }, { 'expense:a': 0 })
  const result = await execute(pay)
  assert.deepEqual(await execute(pay), result)
  await assert.rejects(execute(command('budget.update', fields, { 'expense:a': 0 })), { code: 'CONFLICT' })
  await assert.rejects(execute(command('budget.categories', { categories: [] }, { categories: 0 })), { code: 'CONFLICT' })
  for (const row of [payment, { ...payment, id: 'q', refund: true, amount: 30001 }]) {
    await assert.rejects(execute(command('budget.payment', { id: 'a', payment: row }, { 'expense:a': 1 })), { code: 'INVALID_INPUT' })
  }
  await assert.rejects(execute(command('budget.delete', { id: 'a' }, { 'expense:a': 1 })), { code: 'INVALID_INPUT' })
  const saved = (await service.read('project', 'manager'))!.data as Core
  assert.deepEqual(saved.budget?.items, [{ ...item, revision: 1 }])
})

test('family bed changes retain notes, check nightly capacity and split the hotel summary by bed layout', () => {
  const c = emptyCore()
  c.config.stayDates = ['2027-01-01']
  c.guestOrder = ['a', 'b', 'c', 'd']
  for (const id of c.guestOrder) c.guests[id] = newGuest(id, id, '')
  const handlers = coreHandlers()
  function run(core: Core, type: string, payload: Json, expectedRevisions: Record<string, number> = {}) {
    return handlers.get(type)!.apply(core, { type, payload, expectedRevisions, projectId: 'p', dataEpoch: 'e', operationId: randomUUID(), commandVersion: 1 }) as Core
  }
  const room = { label: '亲子房1', type: '亲子房', familyBeds: 'double' }
  assert.throws(() => run(c, 'room.add', { id: 'r', ...room, type: '标间' }), { code: 'INVALID_INPUT' })
  assert.throws(() => run(c, 'room.add', { id: 'r', ...room, familyBeds: 'bad' }), { code: 'INVALID_INPUT' })
  const assigned = run(c, 'room.assignGuests', { id: 'r', newRoom: room, byNight: true, guestIds: c.guestOrder, dates: c.config.stayDates },
    { config: 0, 'guest:a': 0, 'guest:b': 0, 'guest:c': 0, 'guest:d': 0 })
  assert.equal(roomOccupancy(assigned.rooms.r, guestViews(assigned), c.config.stayDates).over.length, 0)
  assert.equal(linkedQuantities(assigned).familyFour, 1)
  const mixed = run(assigned, 'room.update', { id: 'r', patch: { familyBeds: 'mixed', notes: '安静' } }, { 'room:r': 0 })
  assert.equal(roomOccupancy(mixed.rooms.r, guestViews(mixed), c.config.stayDates).over.length, 1)
  const wb = buildRoomWorkbook(roomViews(mixed), guestViews(mixed), c.config.stayDates, true)
  const detail = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets['住宿明细'])[0]
  assert.equal(detail.床型及人数, '1.35m + 1.8m · 3 人')
  assert.equal(detail.备注, '安静')
  const night = XLSX.utils.sheet_to_json<Record<string, number>>(wb.Sheets['每晚用房'])[0]
  assert.equal(night['1.35m + 1.8m · 3 人'], 1)
  assert.equal(night['两张 1.5m · 4 人'], 0)
  assert.equal(night.合计用房, 1)
  const changed = run(mixed, 'room.update', { id: 'r', patch: { type: '标间' } }, { 'room:r': 1 })
  assert.equal(changed.rooms.r.familyBeds, undefined)
  assert.equal(changed.rooms.r.notes, '安静')
})
