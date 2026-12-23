import { guestViews, householdMembers } from './households.ts'
import { guestStays, stayInRoom } from './guestStays.ts'
import { roomViews } from './roomNights.ts'
import { nextRoomLabel } from './roomLabel.ts'
import { createStore } from 'zustand/vanilla'
import type { WeddingState } from '../types/weddingState.ts'
import type { projectRepository } from './repository.ts'
import type { Core } from './core.ts'
import type { Json } from './protocol.ts'

/** Adapts the existing page vocabulary once, with no legacy database calls. */
export function createPageStore(projectId: string, repo: ReturnType<typeof projectRepository>, notice: (message: string) => void) {
  const current = (): Core => {
    const snapshot = repo.getSnapshot().snapshot
    if (!snapshot) throw Error('PROJECT_NOT_READY')
    return snapshot.data
  }
  const unsupported = () => notice('此操作正在接入恢复机制，暂不可用。')
  const revisionsFor = (refs: string[]) => {
    const c = current(), revisions: Record<string, number> = {}
    for (const ref of refs) {
      const [kind, id] = ref.split(':')
      revisions[ref] = kind === 'guest' ? c.guests[id]?.revision : kind === 'table' ? c.tables[id]?.revision : kind === 'room' ? c.rooms[id]?.revision : kind === 'note' ? repo.getSnapshot().snapshot?.notes?.find(n => n.id === id)?.revision ?? -1 : c.config.revision
    }
    return revisions
  }
  const send = (type: string, payload: Json, refs: string[] = []) =>
    repo.dispatch(type, payload, revisionsFor(refs))
  const saveLocal = (type: string, payload: Json, refs: string[] = []) =>
    repo.dispatchLocal(type, payload, revisionsFor(refs))
  const tableRefs = (id: string) => [`table:${id}`, ...Object.values(current().guests).filter(g => g.tableId === id).map(g => `guest:${g.id}`)]
  const addingLabels = new Set<string>()
  const store = createStore<WeddingState>()(() => ({
    projectId, projectTitle: '', mainStagePos: null, guests: [], tables: [], rooms: [], notes: [], customGroups: [], stayDates: [], sharedLinks: [],
    setProjectTitle: title => send('project.update', { patch: { title } }, ['config']),
    setMainStagePos: mainStagePos => saveLocal('project.update', { patch: { mainStagePos } }, ['config']),
    addSharedLink: unsupported, renameSharedLink: unsupported, removeSharedLink: unsupported,
    addGuest: (name, group, phone) => send('guest.add', { id: crypto.randomUUID(), name, group, phone: phone ?? '' }),
    addHousehold: (name, group, count) => send('household.create', {
      id: crypto.randomUUID(), name, group, guestIds: Array.from({ length: count }, () => crypto.randomUUID()),
    }),
    mergeHousehold: (name, guestIds, id) => send('household.merge', { id: id ?? crypto.randomUUID(), name, guestIds },
      guestIds.map(guestId => `guest:${guestId}`)),
    setHouseholdStatus: (id, patch) => {
      const members = householdMembers(current(), id)
      const refs = members.map(guest => `guest:${guest.id}`)
      if ('stayNeed' in patch && patch.stayNeed === 'not_needed' && members.some(guest => guest.roomId)) {
        return saveLocal('guest.clearStayNeed', { id, scope: 'household' }, refs)
      }
      return saveLocal('household.setStatus', { id, patch }, refs)
    },
    updateGuest: (id, patch) => {
      const converted: Record<string, Json> = {}
      for (const key of ['name', 'group', 'phone', 'notes', 'side', 'attendance', 'travelMode'] as const) if (Object.hasOwn(patch, key)) converted[key] = patch[key] ?? ''
      if (patch.status && !patch.attendance) converted.attendance = patch.status === 'confirmed' ? 'confirmed' : 'pending'
      return saveLocal('guest.update', { id, patch: converted }, [`guest:${id}`])
    },
    removeGuest: id => {
      const core = current(), householdId = core.guests[id]?.household?.id
      return householdId
        ? send('guest.delete', { id, householdId }, householdMembers(core, householdId).map(g => `guest:${g.id}`))
        : send('guest.delete', { id }, [`guest:${id}`])
    },
    swapGuestSeats: (firstId, secondId) => {
      const c = current(), first = c.guests[firstId], second = c.guests[secondId]
      if (!first?.tableId || !second?.tableId) return
      return saveLocal('guest.swapSeats', { firstId, secondId }, [`guest:${firstId}`, `guest:${secondId}`, `table:${first.tableId}`, `table:${second.tableId}`])
    },
    assignGuestToTable: (id, tableId, seatIndex) => tableId === null
      ? saveLocal('guest.unassign', { id }, [`guest:${id}`])
      : saveLocal('guest.assign', { id, tableId, seatIndex }, [`guest:${id}`, `table:${tableId}`]),
    assignGuestToRoom: (id, roomId) => roomId === null ? send('guest.clearRoom', { id }, [`guest:${id}`]) : send('guest.assignRoom', { id, roomId }, [`guest:${id}`, ...(roomId ? [`room:${roomId}`] : [])]),
    setGuestStayNeed: (id, stayNeed) => current().guests[id]?.roomId && stayNeed === 'not_needed'
      ? saveLocal('guest.clearStayNeed', { id }, [`guest:${id}`])
      : saveLocal('guest.setStayNeed', { id, stayNeed }, [`guest:${id}`]),
    clearGuestRoom: (id, roomId) => send('guest.clearRoom', { id, roomId }, [`guest:${id}`]),
    setGuestStayDates: (id, dates, roomId) => saveLocal('guest.setStayDates',
      roomId ? { id, dates, roomId } : { id, dates }, [`guest:${id}`, 'config', ...(roomId ? [`room:${roomId}`] : [])]),
    setTwinGift: (enabled, date) => send('stayGift.update', { enabled, date }, ['config']),
    addCustomGroup: group => send('group.add', { group }, ['config']),
    addTable: (seats, x, y) => {
      const used = new Set(Object.values(current().tables).map(table => table.label))
      let number = 1
      while (used.has(`第${number}桌`) || addingLabels.has(`第${number}桌`)) number++
      const label = `第${number}桌`
      addingLabels.add(label)
      return saveLocal('table.add', { id: crypto.randomUUID(), label, seats, x, y }).finally(() => addingLabels.delete(label))
    },
    insertSeat: (id, guestId, seatIndex) => saveLocal('table.insertSeat', { id, guestId, seatIndex }, tableRefs(id)),
    resizeTable: (id, seats) => saveLocal('table.resize', { id, seats }, tableRefs(id)),
    updateTable: (id, patch) => saveLocal('table.update', { id, patch: JSON.parse(JSON.stringify(patch)) }, [`table:${id}`]),
    removeTable: id => saveLocal('table.deleteWithGuests', { id }, tableRefs(id)),
    addRoom: async (type, familyBeds) => {
      const id = crypto.randomUUID(), label = nextRoomLabel(Object.values(current().rooms), type)
      return await saveLocal('room.add', { id, label, type, ...(familyBeds ? { familyBeds } : {}) }) ? id : null
    },
    arrangeRoom: (roomId, guestIds, dates) => {
      return send('room.assignGuests', { id: roomId, guestIds, dates, byNight: true }, [`room:${roomId}`, 'config', ...guestIds.map(id => `guest:${id}`)])
    },
    updateRoom: (id, patch) => saveLocal('room.update', { id, patch: JSON.parse(JSON.stringify(patch)) }, [`room:${id}`]),
    removeRoom: id => send('room.deleteWithAssignments', { id }, [`room:${id}`, ...Object.values(current().guests).filter(g => stayInRoom(g, id)).map(g => `guest:${g.id}`)]),
    addStayDate: date => send('stayDate.add', { date }, ['config']),
    removeStayDate: date => send('stayDate.remove', { date }, ['config', ...Object.values(current().guests).filter(g => guestStays(g).some(stay => stay.dates.includes(date))).map(g => `guest:${g.id}`), ...Object.values(current().rooms).filter(room => room.stayDates?.includes(date)).map(room => `room:${room.id}`)]), setStayDates: unsupported,
    addNote: (category, title, content, images) => {
      if (images.length) { notice('当前只保存文本笔记，图片附件已延后。'); return Promise.resolve(false) }
      return send('note.add', { id: crypto.randomUUID(), category, title, content })
    },
    updateNote: (id, patch) => {
      const old = repo.getSnapshot().snapshot?.notes?.find(n => n.id === id)
      if (!old || patch.images?.length) { notice('笔记不存在或包含尚未支持的图片。'); return Promise.resolve(false) }
      return send('note.update', { id, category: patch.category ?? old.category, title: patch.title ?? old.title, content: patch.content ?? old.content }, [`note:${id}`])
    }, removeNote: id => send('note.delete', { id }, [`note:${id}`]),
  }))
  let displayed: ReturnType<typeof repo.getSnapshot>['snapshot'] | undefined
  const apply = () => {
    const snapshot = repo.getSnapshot().snapshot
    if (snapshot === displayed) return
    displayed = snapshot
    if (!snapshot) {
      store.setState({ projectTitle: '', mainStagePos: null, customGroups: [], stayDates: [], twinGiftDate: undefined, guests: [], notes: [], tables: [], rooms: [] })
      return
    }
    const c = snapshot.data, normalizedRooms = roomViews(c)
    store.setState({ projectTitle: c.config.title, mainStagePos: c.config.mainStagePos, customGroups: c.config.customGroups, stayDates: c.config.stayDates, twinGiftDate: c.config.twinGiftDate,
      guests: guestViews(c),
      notes: (snapshot.notes ?? []).map(note => ({ ...note, images: [] })),
      tables: c.tableOrder.map(id => c.tables[id]), rooms: normalizedRooms })
  }
  apply()
  return { store, unsubscribe: repo.subscribe(apply) }
}
