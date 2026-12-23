import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { commandService, hashSecret } from '../../server/fusion/commandService.ts'
import { coreHandlers } from '../../server/fusion/coreHandlers.ts'
import { recycleService } from '../../server/fusion/recycleService.ts'
import { emptyCore } from '../../src/fusion/core.ts'
import type { Core } from '../../src/fusion/core.ts'
import { newGuest } from '../../src/fusion/households.ts'
import { guestStays } from '../../src/fusion/guestStays.ts'
import { accommodationBilling } from '../../src/utils/accommodation.ts'
import type { Guest } from '../../src/types/index.ts'
import type { Command, Json } from '../../src/fusion/protocol.ts'
import { MemoryStore } from './memoryStore.ts'

function setup(core: Core) {
  const store = new MemoryStore()
  store.seed('project', { collaborationHash: hashSecret('collab'), managementHash: hashSecret('manager') },
    { dataEpoch: 'first', snapshotRevision: 12, data: core })
  const service = commandService(store, coreHandlers())
  const command = (type: string, payload: Json, expectedRevisions: Record<string, number> = {}): Command => ({
    projectId: 'project', dataEpoch: 'first', operationId: randomUUID(), commandVersion: 1, type, payload, expectedRevisions,
  })
  const read = async () => (await service.read('project', 'collab'))!.data as Core
  return { store, service, command, read }
}

test('approved household correction is one version-bound write, keeps arrangements and only fills adjacent gaps', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-02']
  core.tables.t = { id: 't', revision: 0, label: '桌1', seats: 8, x: 0, y: 0, rotation: 0 }
  core.tableOrder = ['t']
  core.rooms.r = { id: 'r', revision: 0, label: '标间1', type: '标间', notes: '' }
  core.roomOrder = ['r']
  const anchor = { ...newGuest('g', '甲4', '亲友'), side: 'shared' as const, attendance: 'confirmed' as const,
    roomId: 'r', stayNeed: 'needed' as const, stayDates: core.config.stayDates, phone: '000123', tableId: 't', seatIndex: 0, revision: 2 }
  core.guests = { g: anchor, b: { ...newGuest('b', '乙1', '亲友'), tableId: 't', seatIndex: 2 },
    c: { ...newGuest('c', '乙2', '亲友'), tableId: 't', seatIndex: 6 } }
  core.guestOrder = ['g', 'b', 'c']
  const { service, store, read, command } = setup(core)
  const reconcile = command('household.reconcile', { households: [
    { id: 'h1', name: '甲', memberIds: ['g'], additions: ['a1', 'a2', 'a3'].map((id, i) => ({ id, name: '甲' + (i + 1) })) },
    { id: 'h2', name: '乙', memberIds: ['b', 'c'], additions: [] },
  ] }, { snapshot: 12, 'guest:g': 2, 'guest:b': 0, 'guest:c': 0 })
  await assert.rejects(service.execute(reconcile, 'collab'), { code: 'FORBIDDEN' })
  await assert.rejects(service.execute({ ...reconcile, expectedRevisions: { ...reconcile.expectedRevisions, snapshot: 11 } }, 'manager'), { code: 'CONFLICT' })
  store.failReceipt = true
  await assert.rejects(service.execute(reconcile, 'manager'))
  assert.deepEqual(await read(), core)
  store.failReceipt = false
  const receipt = await service.execute(reconcile, 'manager')
  assert.deepEqual(await service.execute(reconcile, 'manager'), receipt)
  const result = await read()
  assert.deepEqual(result.guests.g, { ...anchor, household: { id: 'h1', name: '甲' }, revision: 3 })
  assert.deepEqual(result.guests.b, { ...core.guests.b, household: { id: 'h2', name: '乙' }, revision: 1 })
  assert.deepEqual(result.guests.c, { ...core.guests.c, household: { id: 'h2', name: '乙' }, revision: 1 })
  assert.deepEqual(['a1', 'a2', 'a3'].map(id => [result.guests[id].tableId, result.guests[id].seatIndex]), [['t', 1], ['t', 7], [null, null]])
  for (const id of ['a1', 'a2', 'a3']) {
    const g = result.guests[id]
    assert.equal(g.group, anchor.group); assert.equal(g.side, anchor.side)
    assert.equal(g.phone, ''); assert.equal(g.attendance, 'pending'); assert.equal(g.stayNeed, 'pending')
    assert.deepEqual(guestStays(g), [])
  }
})

test('a new household creates independent people, and shared travel can have an individual override', async () => {
  const { service, read, command } = setup(emptyCore())
  await service.execute(command('household.create', { id: 'h', name: '家庭', group: '亲友', guestIds: ['g1', 'g2'] }), 'collab')
  const created = await read()
  assert.deepEqual(created.guestOrder, ['g1', 'g2'])
  assert.deepEqual(Object.values(created.guests).map(g => [g.name, g.household?.id, g.tableId]), [['家庭1', 'h', null], ['家庭2', 'h', null]])
  await service.execute(command('household.setTravel', { id: 'h', travelMode: 'charter' }, { 'guest:g1': 0, 'guest:g2': 0 }), 'collab')
  await service.execute(command('guest.update', { id: 'g2', patch: { travelMode: 'rail' } }, { 'guest:g2': 1 }), 'collab')
  await assert.rejects(service.execute(command('household.setTravel', { id: 'h', travelMode: 'driving' }, { 'guest:g1': 1, 'guest:g2': 1 }), 'collab'), { code: 'CONFLICT' })
  assert.deepEqual(Object.values((await read()).guests).map(g => g.travelMode), ['charter', 'rail'])
})

test('room changes by night preserve existing stays and the gift offsets one scheduled twin night at most', async () => {
  const core = emptyCore(), early = '2026-12-31', first = '2027-01-01', second = '2027-01-02'
  core.config.stayDates = [early, first, second]
  core.guests = { a: newGuest('a', '甲', ''), b: newGuest('b', '乙', ''), c: newGuest('c', '丙', '') }
  core.guestOrder = ['a', 'b', 'c']
  core.rooms = { s: { id: 's', label: '套房1', type: '套房', revision: 0, notes: '', reservedGuestIds: ['a', 'b'] },
    t: { id: 't', label: '标间1', type: '标间', revision: 0, notes: '' } }
  core.roomOrder = ['s', 't']
  const { service, store, read, command } = setup(core)
  const assign = (id: string, guestIds: string[], dates: string[], expected: Record<string, number>) =>
    service.execute(command('room.assignGuests', { id, guestIds, dates, byNight: true }, { config: 0, [`room:${id}`]: 0, ...expected }), 'collab')
  await assign('s', ['a', 'b'], [first, second], { 'guest:a': 0, 'guest:b': 0 })
  await assign('t', ['a', 'b'], [early], { 'guest:a': 1, 'guest:b': 1 })
  await assert.rejects(assign('t', ['a'], [first], { 'guest:a': 2 }), { code: 'CONFLICT' })
  await assert.rejects(assign('s', ['c'], [early], { 'guest:c': 0 }), { code: 'CONFLICT' })
  const saved = await read()
  assert.deepEqual(guestStays(saved.guests.a), [{ roomId: 's', dates: [first, second] }, { roomId: 't', dates: [early] }])
  const bills = (date: string | null) => {
    const guests: Guest[] = Object.values(saved.guests).map(g => ({ ...g, status: 'unassigned' }))
    return accommodationBilling(Object.values(saved.rooms), guests, core.config.stayDates, date)
  }
  assert.deepEqual(bills(null).nights.map(n => [n.twin, n.suite, n.people]), [[1, 0, 2], [0, 1, 2], [0, 1, 2]])
  assert.deepEqual([bills(null).actual, bills(null).billed, bills(first).gifted, bills(early).gifted], [3, 2, 0, 1])
  const clear = command('guest.clearRoom', { id: 'a', roomId: 's' }, { 'guest:a': 2 })
  await recycleService(store).execute(clear, 'collab')
  assert.deepEqual(guestStays((await read()).guests.a), [{ roomId: 't', dates: [early] }])
  await recycleService(store).execute(command('recycle.restore', { id: clear.operationId }, { 'guest:a': 3 }), 'collab')
  assert.deepEqual(guestStays((await read()).guests.a), guestStays(saved.guests.a))
  await service.execute(command('room.assignGuests', { id: 't', guestIds: ['a'], dates: [early, first], byNight: true, moveConflictingNights: true },
    { config: 0, 'room:t': 0, 'guest:a': 4 }), 'collab')
  const moved = await read()
  assert.deepEqual(guestStays(moved.guests.a), [{ roomId: 's', dates: [second] }, { roomId: 't', dates: [early, first] }])
  assert.deepEqual(guestStays(moved.guests.b), guestStays(saved.guests.b))
})

test('manually grouping guests preserves their assignments and rejects partial moves from existing households', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-02']
  core.tables.t = { id: 't', revision: 0, label: '桌1', seats: 8, x: 0, y: 0, rotation: 0 }
  core.tableOrder = ['t']
  core.rooms.r = { id: 'r', revision: 0, label: '标间1', type: '标间', notes: '' }
  core.roomOrder = ['r']
  core.guests = {
    a: { ...newGuest('a', '甲', '亲友'), tableId: 't', seatIndex: 1, roomId: 'r', stayDates: ['2027-01-02'], stayNeed: 'needed' },
    b: { ...newGuest('b', '乙', '同事'), attendance: 'confirmed', travelMode: 'rail' },
    c: newGuest('c', '丙', '亲友'),
  }
  core.guestOrder = ['a', 'b', 'c']
  const { service, command, read } = setup(core)
  const house = { id: 'h', name: '甲乙' }
  const merge = command('household.merge', { ...house, guestIds: ['a', 'b'] }, { 'guest:a': 0, 'guest:b': 0 })
  const receipt = await service.execute(merge, 'collab')
  assert.deepEqual(await service.execute(merge, 'collab'), receipt)
  const grouped = await read()
  assert.deepEqual(grouped.guestOrder, core.guestOrder)
  for (const id of ['a', 'b']) assert.deepEqual(grouped.guests[id], { ...core.guests[id], household: house, revision: 1 })
  assert.deepEqual(grouped.guests.c, core.guests.c)
  await assert.rejects(service.execute(command('household.merge', { id: 'x', name: '只取一人', guestIds: ['a', 'c'] },
    { 'guest:a': 1, 'guest:c': 0 }), 'collab'), { code: 'CONFLICT' })
  await assert.rejects(service.execute(command('household.merge', { ...house, guestIds: ['a', 'b', 'c'] },
    { 'guest:a': 1, 'guest:b': 0, 'guest:c': 0 }), 'collab'), { code: 'CONFLICT' })
  assert.deepEqual(await read(), grouped)
})

test('household status updates every member atomically and the whole lodging change can be restored', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-02']
  core.tables.t = { id: 't', revision: 0, label: '桌1', seats: 8, x: 0, y: 0, rotation: 0 }
  core.tableOrder = ['t']
  core.rooms.r = { id: 'r', revision: 0, label: '标间1', type: '标间', notes: '' }
  core.roomOrder = ['r']
  const household = { id: 'h', name: '甲乙' }
  core.guests = {
    a: { ...newGuest('a', '甲', '亲友'), household, tableId: 't', seatIndex: 1, roomId: 'r', stayDates: ['2027-01-02'], stayNeed: 'needed' },
    b: { ...newGuest('b', '乙', '同事'), household, tableId: 't', seatIndex: 2 },
  }
  core.guestOrder = ['a', 'b']
  const { service, store, command, read } = setup(core)
  const set = (patch: Json, revision: number) => service.execute(command('household.setStatus', { id: household.id, patch },
    { 'guest:a': revision, 'guest:b': revision }), 'collab')
  await assert.rejects(service.execute(command('household.setStatus', { id: household.id, patch: { attendance: 'confirmed' } },
    { 'guest:a': 0 }), 'collab'), { code: 'CONFLICT' })
  await assert.rejects(set({ stayNeed: 'not_needed' }, 0), { code: 'INVALID_INPUT' })
  assert.deepEqual(await read(), core)
  await set({ attendance: 'declined' }, 0)
  await set({ travelMode: 'driving' }, 1)
  const ready = await read()
  for (const guest of Object.values(ready.guests)) assert.deepEqual([guest.attendance, guest.travelMode, guest.tableId], ['declined', 'driving', null])
  assert.equal(ready.guests.a.roomId, 'r')
  const commandToClear = command('guest.clearStayNeed', { id: household.id, scope: 'household' }, { 'guest:a': 2, 'guest:b': 2 })
  const recycle = recycleService(store)
  await recycle.execute(commandToClear, 'collab')
  const cleared = await read()
  for (const guest of Object.values(cleared.guests)) assert.deepEqual([guest.stayNeed, guest.roomId, guest.stayDates], ['not_needed', null, []])
  await recycle.execute(command('recycle.restore', { id: commandToClear.operationId }, { 'guest:a': 3, 'guest:b': 3 }), 'collab')
  const restored = await read()
  for (const id of ['a', 'b']) assert.deepEqual(restored.guests[id], { ...ready.guests[id], revision: 4 })
})

test('deleting a household member renumbers people atomically, keeps their arrangements and supports restoration', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-02']
  core.tables.t = { id: 't', revision: 0, label: '亲友桌', seats: 8, x: 2, y: 4, rotation: 0 }
  core.tableOrder = ['t']
  core.rooms.r = { id: 'r', label: '标间', type: '标间', revision: 0, notes: '' }
  core.roomOrder = ['r']
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    core.guests[id] = { ...newGuest(id, '李2' + (i + 1), '朋友'), household: { id: 'family', name: '李2' },
      tableId: 't', seatIndex: i, attendance: 'confirmed', roomId: 'r', stayDates: ['2027-01-02'], stayNeed: 'needed' }
  }
  core.guestOrder = ['c', 'b', 'a']
  const { store, read, command } = setup(core)
  const recycle = recycleService(store)
  const remove = (id: string, revs: Record<string, number>) => command('guest.delete', { id, householdId: 'family' }, revs)
  const drop = remove('b', { 'guest:a': 0, 'guest:b': 0, 'guest:c': 0 })
  await assert.rejects(recycle.execute(remove('b', { 'guest:b': 0 }), 'collab'), { code: 'CONFLICT' })
  assert.deepEqual(await read(), core)
  const receipt = await recycle.execute(drop, 'collab')
  assert.deepEqual(await recycle.execute(drop, 'collab'), receipt)
  const two = await read()
  assert.deepEqual(two.guests.c, { ...core.guests.c, name: '李22', revision: 1 })
  assert.deepEqual(two.guests.a, core.guests.a)
  await recycle.execute(command('recycle.restore', { id: drop.operationId }, { 'guest:c': 1 }), 'collab')
  const restored = await read()
  assert.deepEqual(restored.guestOrder, core.guestOrder)
  assert.deepEqual(restored.guests.c, { ...core.guests.c, revision: 2 })
  assert.deepEqual(restored.guests.b, { ...core.guests.b, revision: 1 })
  await recycle.execute(remove('b', { 'guest:a': 0, 'guest:b': 1, 'guest:c': 2 }), 'collab')
  await recycle.execute(remove('a', { 'guest:a': 0, 'guest:c': 3 }), 'collab')
  assert.deepEqual((await read()).guests.c, { ...core.guests.c, name: '李2', revision: 4 })
})

test('a merged household keeps a personally entered name after deleting the other member', async () => {
  const core = emptyCore()
  for (const [id, name] of [['a', '甲'], ['b', '乙']]) {
    core.guests[id] = { ...newGuest(id, name, '家人'), household: { id: 'h', name: '甲乙一家' } }
  }
  core.guestOrder = ['a', 'b']
  const { store, read, command } = setup(core)
  await recycleService(store).execute(command('guest.delete', { id: 'a', householdId: 'h' }, { 'guest:a': 0, 'guest:b': 0 }), 'collab')
  assert.deepEqual((await read()).guests.b, core.guests.b)
})

test('creating and seating a household preserves the requested seat order and rejects occupied seats as one operation', async () => {
  const core = emptyCore()
  core.tables.t = { id: 't', label: '亲友桌', seats: 8, revision: 0, x: 0, y: 0, rotation: 0 }
  core.tableOrder = ['t']
  const { service, command, read } = setup(core)
  const create = command('household.create', { id: 'h', name: '家人', group: '亲友', guestIds: ['a', 'b'],
    seating: { tableId: 't', seats: [7, 0] } }, { 'table:t': 0 })
  const receipt = await service.execute(create, 'collab')
  assert.deepEqual(await service.execute(create, 'collab'), receipt)
  const seated = await read()
  assert.deepEqual(seated.guestOrder.map(id => [seated.guests[id].name, seated.guests[id].seatIndex]), [['家人1', 7], ['家人2', 0]])
  const extra = (seats: number[], revision = 0) => command('household.create', { id: 'h2', name: '同学', group: '', guestIds: ['c', 'd'],
    seating: { tableId: 't', seats } }, { 'table:t': revision })
  await assert.rejects(service.execute(extra([1, 0]), 'collab'), { code: 'SEAT_OCCUPIED' })
  await assert.rejects(service.execute(extra([1, 2], 1), 'collab'), { code: 'CONFLICT' })
  for (const seats of [[1], [1, 1], [1, 8]]) await assert.rejects(service.execute(extra(seats), 'collab'), { code: 'INVALID_INPUT' })
  assert.deepEqual(await read(), seated)
})

test('a new room and its guest are saved together, including an explicit move of selected nights only', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-01', '2027-01-02']
  core.rooms.r = { id: 'r', type: '标间', label: '标间1', notes: '', revision: 0 }
  core.roomOrder = ['r']
  core.guests.a = { ...newGuest('a', '甲', '亲友'), roomId: 'r', stayNeed: 'needed', stayDates: [...core.config.stayDates] }
  core.guestOrder = ['a']
  const { command, service, read } = setup(core)
  const payload = { id: 'new', newRoom: { label: '标间2', type: '标间' }, byNight: true, guestIds: ['a'], dates: ['2027-01-02'] }
  const refs = { config: 0, 'guest:a': 0 }
  await assert.rejects(service.execute(command('room.assignGuests', payload, refs), 'collab'), { code: 'CONFLICT' })
  assert.deepEqual(await read(), core)
  const transfer = command('room.assignGuests', { ...payload, moveConflictingNights: true }, refs)
  const receipt = await service.execute(transfer, 'collab')
  assert.deepEqual(await service.execute(transfer, 'collab'), receipt)
  const updated = await read()
  assert.deepEqual(updated.roomOrder, ['r', 'new'])
  assert.deepEqual(guestStays(updated.guests.a), [{ roomId: 'r', dates: ['2027-01-01'] }, { roomId: 'new', dates: ['2027-01-02'] }])
})

test('deleting a whole household checks every revision and restores order, seats and rooms together', async () => {
  const core = emptyCore()
  core.config.stayDates = ['2027-01-01']
  core.tables.t = { id: 't', label: '亲友桌', seats: 8, revision: 0, x: 0, y: 0, rotation: 0 }
  core.rooms.r = { id: 'r', type: '亲子房', label: '亲子房1', notes: '', revision: 0 }
  core.tableOrder = ['t']
  core.roomOrder = ['r']
  core.guestOrder = ['b', 'other', 'a']
  core.guests.other = newGuest('other', '同名', '')
  for (const [seatIndex, id] of ['a', 'b'].entries()) {
    core.guests[id] = { ...newGuest(id, '同名' + id, ''), household: { id: 'h', name: '同名' }, tableId: 't', seatIndex,
      roomId: 'r', stayNeed: 'needed', stayDates: ['2027-01-01'] }
  }
  const { store, command, read } = setup(core)
  const service = recycleService(store)
  const payload = { id: 'h', scope: 'household' }
  await assert.rejects(service.execute(command('guest.delete', payload, { 'guest:a': 0 }), 'collab'), { code: 'CONFLICT' })
  assert.deepEqual(await read(), core)
  const drop = command('guest.delete', payload, { 'guest:a': 0, 'guest:b': 0 })
  const receipt = await service.execute(drop, 'collab')
  assert.deepEqual(await service.execute(drop, 'collab'), receipt)
  assert.deepEqual((await read()).guestOrder, ['other'])
  await service.execute(command('recycle.restore', { id: drop.operationId }), 'collab')
  const restored = await read()
  assert.deepEqual(restored.guestOrder, core.guestOrder)
  for (const id of ['a', 'b']) assert.deepEqual(restored.guests[id], { ...core.guests[id], revision: 1 })
})
