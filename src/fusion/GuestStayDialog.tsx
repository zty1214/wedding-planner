import { useContext, useRef, useState } from 'react'
import { BedDouble, Check, Plus, Search, X } from 'lucide-react'
import FusionDialog from './FusionDialog'
import { RepositoryContext } from './RepositoryContext'
import { useWeddingStore } from './PageContext'
import { guestStays, stayInRoom } from './guestStays'
import { nextRoomLabel } from './roomLabel'
import { FUSION_ROOM_TYPES, bedLabel, roomCapacity } from '../types'
import type { FamilyBeds, Guest, RoomType } from '../types'
import { formatNightCN } from '../utils/date'

export default function GuestStayDialog({ guest, onClose }: { guest: Guest; onClose: () => void }) {
  const repo = useContext(RepositoryContext)!
  const { guests, rooms, stayDates, tables } = useWeddingStore()
  const initial = useRef(repo.getSnapshot().snapshot!)
  const [roomId, setRoomId] = useState(guest.roomId)
  const [beds, setBeds] = useState<FamilyBeds>('mixed')
  const [newType, setNewType] = useState<RoomType | null>(null)
  const [selected, setSelected] = useState(guest.stayDates)
  const [query, setQuery] = useState('')
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const stays = guestStays(guest)
  const room = rooms.find(r => r.id === roomId)
  const type = newType ?? room?.type
  const label = newType ? nextRoomLabel(rooms, newType) : room?.label
  const needle = query.trim().toLowerCase()
  const residents = new Map<string, Guest[]>()
  for (const person of guests) {
    for (const stay of guestStays(person)) {
      const group = residents.get(stay.roomId) ?? []
      group.push(person)
      residents.set(stay.roomId, group)
    }
  }
  const occupants = (id: string) => residents.get(id) ?? []
  const priority = (id: string) => {
    if (stayInRoom(guest, id)) return 0
    if (guest.household && occupants(id).some(g => g.household?.id === guest.household?.id)) return 1
    return occupants(id).length ? 3 : 2
  }
  const available = rooms.filter(r => !r.reservedGuestIds || r.reservedGuestIds.includes(guest.id))
  const matches = available.filter(r => [r.label, r.type, ...occupants(r.id).map(g => g.name)]
    .some(value => value.toLowerCase().includes(needle)))
    .sort((a, b) => priority(a.id) - priority(b.id) || a.label.localeCompare(b.label, 'zh-CN', { numeric: true }))
  const conflicts = stays.filter(stay => stay.roomId !== roomId && stay.dates.some(d => selected.includes(d)))
  const elsewhere = (id: string) => rooms.find(r => r.id === id)?.label ?? '其他房间'
  const table = tables.find(t => t.id === guest.tableId)
  const others = room ? occupants(room.id).filter(g => g.id !== guest.id) : []
  const over = room && selected.some(d => others.filter(g => stayInRoom(g, room.id)?.dates.includes(d)).length >= roomCapacity(room))
  const currentDates = room && stayInRoom(guest, room.id)?.dates
  const unchanged = currentDates && currentDates.length === selected.length && currentDates.every(d => selected.includes(d))

  function choose(id: string | null, create: RoomType | null) {
    if (roomId === id && newType === create) return
    setRoomId(id)
    setNewType(create)
    const existing = id ? stayInRoom(guest, id) : undefined
    setSelected(existing?.dates ?? (currentDates ? [] : selected))
    setError('')
  }

  async function addDate() {
    if (busy || !date || stayDates.includes(date)) return
    setBusy(true)
    const snapshot = repo.getSnapshot().snapshot
    if (snapshot && await repo.dispatchLocal('stayDate.add', { date }, { config: snapshot.data.config.revision }, initial.current.dataEpoch)) {
      setSelected(current => [...new Set([...current, date])].sort())
      setDate('')
      setError('')
    } else setError('日期未保存，请检查顶部的同步状态。')
    setBusy(false)
  }

  async function save() {
    if (busy || unchanged || !type || !label || (!room && !newType)) return
    const snapshot = repo.getSnapshot().snapshot
    const original = initial.current.data
    if (!snapshot || snapshot.dataEpoch !== initial.current.dataEpoch ||
        snapshot.data.guests[guest.id]?.revision !== original.guests[guest.id]?.revision ||
        (room && snapshot.data.rooms[room.id]?.revision !== original.rooms[room.id]?.revision) ||
        selected.some(d => !stayDates.includes(d))) {
      setError('安排已变化，请关闭后重新核对。')
      return
    }
    if (room && over && !confirm(`所选晚次会超过${type}建议的 ${roomCapacity(room)} 人，仍要安排吗？`)) return
    const revisions: Record<string, number> = { config: snapshot.data.config.revision, [`guest:${guest.id}`]: original.guests[guest.id].revision }
    if (room) revisions[`room:${room.id}`] = original.rooms[room.id].revision
    setBusy(true)
    const ok = await repo.dispatchLocal('room.assignGuests', {
      id: room?.id ?? crypto.randomUUID(), guestIds: [guest.id], dates: selected, byNight: true,
      ...(newType ? { newRoom: { label, type: newType, ...(newType === '亲子房' ? { familyBeds: beds } : {}) } } : {}),
      ...(conflicts.length ? { moveConflictingNights: true } : {}),
    }, revisions, snapshot.dataEpoch)
    if (ok) onClose()
    else { setError('未能保存，请检查房间和顶部同步状态。'); setBusy(false) }
  }

  return <FusionDialog label="安排住宿" onClose={() => { if (!busy) onClose() }}>
    <section className="guest-arrangement space-y-4">
      <div className="flex justify-between items-start gap-3">
        <div>
          <h2>{guest.name} · 安排住宿</h2>
          <p className="text-sm text-[#746870]">{[table?.label, guest.seatIndex !== null && `第 ${guest.seatIndex + 1} 座`, guest.group].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" aria-label="关闭住宿安排" disabled={busy} onClick={onClose}><X size={18} /></button>
      </div>
      {stays.length > 0 && <div className="text-sm rounded-lg bg-[#f8f5f4] p-3">
        {stays.map(stay => <p key={stay.roomId}>{elsewhere(stay.roomId)} · {stay.dates.map(formatNightCN).join('、') || '晚次待定'}</p>)}
      </div>}
      <fieldset className="min-w-0 space-y-3" disabled={busy}>
        <legend className="font-medium text-sm mb-2">选择房间</legend>
        {available.length > 0 && <>
          <label className="flex items-center gap-2 rounded-lg border border-[#e8e1e4] px-3">
            <Search size={16} /><input type="search" aria-label="搜索房间" placeholder="搜索房号、房型或入住人" value={query}
              onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1" />
          </label>
          <div className="max-h-[24dvh] overflow-y-auto space-y-1">
            {matches.map(r => {
              const names = occupants(r.id).map(g => g.name)
              return <button key={r.id} type="button" aria-pressed={roomId === r.id} onClick={() => choose(r.id, null)}
                className="w-full flex items-center gap-3 text-left">
                <BedDouble size={18} className="shrink-0" />
                <span className="flex-1 min-w-0">{r.label} · {r.type}{r.type === '亲子房' && ' · ' + bedLabel(r.familyBeds)}
                  {priority(r.id) === 1 && <small className="ml-2">同户入住</small>}
                  <span className="block text-xs text-[#746870]">{names.join('、') || '空房'}</span>
                </span>
                {roomId === r.id && <Check size={18} />}
              </button>
            })}
            {!matches.length && <p className="text-sm text-[#746870]">没有匹配的房间</p>}
          </div>
        </>}
        <div className="flex flex-wrap gap-2">
          {FUSION_ROOM_TYPES.map(value => <button type="button" key={value} aria-pressed={newType === value}
            className="flex items-center gap-1 text-sm" onClick={() => choose(null, value)}><Plus size={14} />新建{value}</button>)}
        </div>
        {newType === '亲子房' && <label className="grid gap-1 text-sm">亲子房床型
          <select className="border" value={beds} onChange={e => setBeds(e.target.value as FamilyBeds)}>
            <option value="mixed">{bedLabel('mixed')}</option>
            <option value="double">{bedLabel('double')}</option>
          </select>
        </label>}
        <p className="text-sm font-medium">住宿晚次{label && ` · ${label}`}</p>
        <div className="flex gap-2 flex-wrap">
          {stayDates.map(d => <button type="button" key={d} aria-label={d} aria-pressed={selected.includes(d)}
            onClick={() => setSelected(selected.includes(d) ? selected.filter(day => day !== d) : [...selected, d].sort())}>
            {formatNightCN(d)}
          </button>)}
          <details open={stayDates.length === 0 || !!date} className="w-full text-sm">
            <summary className="cursor-pointer text-[#87384f]">添加项目住宿日期</summary>
            <div className="flex items-center flex-wrap gap-2 mt-2">
              <input type="date" aria-label="新住宿日期" className="border" value={date} onChange={e => setDate(e.target.value)} />
              <button type="button" disabled={!date || stayDates.includes(date)} onClick={addDate}>添加日期</button>
            </div>
          </details>
        </div>
      </fieldset>
      {guest.stayNeed === 'not_needed' && <p className="text-sm text-[#8b5e16]">保存后，该宾客将改为需要住宿。</p>}
      {!selected.length && <p className="text-xs text-[#746870]">未选日期，保存后记为晚次待定。</p>}
      {!!conflicts.length && <p role="alert">将从{conflicts.map(s => `「${elsewhere(s.roomId)}」移入${s.dates.filter(d => selected.includes(d)).map(formatNightCN).join('、')}`).join('，')}，其余晚次保留。</p>}
      {error && <p role="alert">{error}</p>}
      <button type="button" className="arrangement-save w-full" disabled={busy || !type || unchanged}
        onClick={save}>{busy ? '正在保存…' : conflicts.length ? '移入所选晚次' : newType ? '建房并安排入住' : '保存住宿安排'}</button>
    </section>
  </FusionDialog>
}
