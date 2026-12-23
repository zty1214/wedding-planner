import FusionDialog from './FusionDialog'
import { usePendingInputGuard } from './PendingInputGuard'
import { useContext, useEffect, useRef, useState } from 'react'
import { RepositoryContext } from './RepositoryContext'
import { openFieldDraftVault, fieldDraftCommand } from './fieldDrafts'
import type { FieldDraft, FieldDraftVault } from './fieldDrafts'
import { guestStays, stayInRoom } from './guestStays'
import { handoffForm } from './formHandoff'
import { bedLabel, roomCapacity } from '../types'
import { formatNight } from '../utils/date'
import type { Guest, Room } from '../types'

/** Selected guests and their initial nights are one private form and one frozen command. */
export default function FusionRoomArrangement({ room, guests, dates, initialDate, onClose }: {
  room: Room; guests: Guest[]; dates: string[]; initialDate?: string; onClose(message?: string): void
}) {
  const repo = useContext(RepositoryContext)!
  const initial = useRef(repo.getSnapshot().snapshot!)
  const [form, setForm] = useState(() => ({ guestIds: [] as string[], dates: initialDate && dates.includes(initialDate) ? [initialDate] : [] }))
  const [query, setQuery] = useState('')
  const [recovered, setRecovered] = useState(false)
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('正在读取本机草稿…')
  const [saved, setSaved] = useState<FieldDraft[]>([])
  const vault = useRef<FieldDraftVault | null>(null), active = useRef<FieldDraft | null>(null)
  const queue = useRef(Promise.resolve()), sequence = useRef(0), dirty = useRef(false), submitting = useRef(false), mounted = useRef(true)
  usePendingInputGuard(dirty)
  const search = useRef<HTMLInputElement>(null)
  const occupants = guests.filter(guest => stayInRoom(guest, room.id))
  const dateConflicts = guests.filter(guest => form.guestIds.includes(guest.id)
    && guestStays(guest).some(stay => stay.roomId !== room.id && stay.dates.some(date => form.dates.includes(date))))
  const count = form.guestIds.length
  useEffect(() => {
    let opened: FieldDraftVault | null = null
    mounted.current = true
    void openFieldDraftVault().then(async value => {
      opened = value
      if (!mounted.current) { value.close(); return }
      vault.current = value
      const rows = await value.list(repo.projectId)
      if (mounted.current) { setSaved(rows.filter(d => d.kind === 'roomArrangement' && d.entityId === room.id)); setReady(true); setMessage('选择宾客和住宿时间。'); search.current?.focus() }
    }).catch(() => { if (mounted.current) setMessage('本机草稿暂不可用，不能安全保存。请重试。') })
    const unload = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', unload)
    return () => { mounted.current = false; window.removeEventListener('beforeunload', unload); void queue.current.finally(() => opened?.close()) }
  }, [repo, room.id])
  function change(next: typeof form, moveNights = false) {
    if (!ready || recovered || submitting.current || active.current?.handoff) return
    setForm(next); dirty.current = true
    const number = ++sequence.current, snapshot = initial.current
    if (!active.current) active.current = { id: crypto.randomUUID(), projectId: repo.projectId, dataEpoch: snapshot.dataEpoch, entityId: room.id,
      kind: 'roomArrangement', entityRevision: snapshot.data.rooms[room.id].revision, revision: -1, value: '', updatedAt: new Date().toISOString() }
    const affected = next.guestIds
    const revisions: Record<string, number> = { [`room:${room.id}`]: active.current.entityRevision, config: snapshot.data.config.revision }
    for (const id of affected) revisions[`guest:${id}`] = snapshot.data.guests[id]?.revision ?? -1
    const value = JSON.stringify({ guestIds: next.guestIds, dates: next.dates, assignmentMode: moveNights ? 'moveNights' : 'byNight', expectedRevisions: revisions })
    setMessage('正在保存选择到本机…')
    queue.current = queue.current.then(async () => {
      const draft = active.current!
      try {
        active.current = await vault.current!.save({ ...draft, value, updatedAt: new Date().toISOString() }, draft.revision < 0 ? null : draft.revision)
        if (number === sequence.current) { dirty.current = false; if (mounted.current) setMessage('选择已保存在本机，尚未提交。') }
      } catch { if (mounted.current) setMessage('本机保存失败，选择保留在此页面；请重试本机保存。') }
    })
  }
  async function close() {
    if (submitting.current) return
    await queue.current
    if (dirty.current) { setMessage('选择未落盘，暂不能关闭。请先重试本机保存。'); return }
    onClose(active.current ? '本次选择已存为本机草稿。' : undefined)
  }
  async function submit(moveNights = false) {
    const reconciling = !!active.current?.handoff
    if (!ready || submitting.current || (!reconciling && (!count || (!recovered && dateConflicts.length && !moveNights)))) return
    const peak = Math.max(0, ...form.dates.map(date => occupants.filter(guest => stayInRoom(guest, room.id)?.dates.includes(date)).length + count))
    if (!reconciling && peak > roomCapacity(room) && !window.confirm(`所选晚次最多安排${peak}人，超过建议${roomCapacity(room)}人。仍要安排吗？`)) return
    if (moveNights || !active.current) change(form, moveNights)
    submitting.current = true; setBusy(true)
    try {
      await queue.current
      const draft = active.current, snapshot = repo.getSnapshot().snapshot
      if (dirty.current || !draft || !snapshot) return
      const handed = await handoffForm(draft, repo, () => fieldDraftCommand(draft, snapshot),
        (value, revision) => vault.current!.save(value, revision), value => { active.current = value })
      if (!handed) { setMessage('未能完成整批保存，原请求已冻结。请核对当前安排和本机草稿后重试。'); return }
      const state = repo.getSnapshot()
      if (['conflict', 'forbidden', 'failed', 'resume_required'].includes(state.status)) {
        setMessage('整批安排尚未确认，原选择和原请求仍保留。请先处理顶部提示与本机命令草稿，再核对或重新编辑。')
        return
      }
      // Offline or unknown results keep the frozen private form until explicitly reconciled.
      if (state.status === 'synced' && state.pending === 0) await vault.current!.remove(handed)
      active.current = null
      onClose(state.status === 'synced' ? '房间安排已同步。' : '房间安排已存本机，待同步。')
    } catch { setMessage('未完成保存，选择与原请求仍在本机。可能有成员或房间被修改，请核对后重新编辑。') }
    finally { submitting.current = false; if (mounted.current) setBusy(false) }
  }
  async function recover(draft: FieldDraft) {
    if (submitting.current) return
    await queue.current
    if (dirty.current) { setMessage('当前选择未落盘，请先重试本机保存。'); return }
    try {
      const value = JSON.parse(draft.value) as typeof form & { assignmentMode?: string }
      if (!Array.isArray(value.guestIds) || !Array.isArray(value.dates)) throw Error('INVALID_INPUT')
      active.current = structuredClone(draft); setRecovered(true); setForm({ guestIds: value.guestIds, dates: value.dates }); setMessage(value.assignmentMode === 'moveNights' ? '已载入原草稿，包含移入所选晚次。保存时核对原始版本。' : value.assignmentMode ? '已载入原草稿；保留原代次和冲突校验，不会自动覆盖当前安排。' : '旧草稿仍按原房间统一晚次核对；如需逐人安排，请按最新安排另存新草稿。')
    } catch { setMessage('草稿无法载入，请到本机草稿导出原内容。') }
  }
  const needle = query.trim().toLowerCase()
  const matches = guests.filter(g => (!room.reservedGuestIds || room.reservedGuestIds.includes(g.id)) && `${g.name}\n${g.household?.name ?? ''}\n${g.group}\n${g.phone ?? ''}`.toLowerCase().includes(needle))
  const frozen = !!active.current?.handoff
  const movingNights = !recovered && !frozen && dateConflicts.length > 0
  const displayedDates = [...new Set([...dates, ...form.dates])].sort()
  const removedDates = form.dates.filter(date => !dates.includes(date))
  return <FusionDialog label="房间住宿安排" onClose={() => void close()}><section className="planner-room-arrangement">
    <div className="planner-room-arrangement-heading flex items-center justify-between gap-2"><div className="min-w-0"><h2>添加到「{room.label}」</h2><span className="text-xs text-gray-500">{room.type === '亲子房' && bedLabel(room.familyBeds) + ' · '}已选 {count}/{roomCapacity(room)}</span></div><button disabled={busy} onClick={() => void close()}>关闭</button></div>
    {recovered && !frozen && <button disabled={busy} onClick={() => {
      const snapshot = repo.getSnapshot().snapshot
      if (!snapshot) return
      initial.current = snapshot; active.current = null; setRecovered(false)
      setMessage('将按最新安排另存新草稿；原草稿仍保留，可在本机草稿中核对。')
    }}>按最新安排另存新草稿</button>}
    <fieldset disabled={!ready || busy || frozen || recovered} className="planner-room-arrangement-form">
      <legend className="text-sm">住宿时间</legend>
      <div className="planner-room-arrangement-dates flex flex-wrap gap-2">{displayedDates.map(date => <label key={date} title={date} data-selected={form.dates.includes(date)}><input type="checkbox" aria-label={date} checked={form.dates.includes(date)} onChange={() => change({ ...form, dates: form.dates.includes(date) ? form.dates.filter(d => d !== date) : [...form.dates, date].sort() })} /> {formatNight(date)}<small>{date.slice(0, 4)}年</small>{!dates.includes(date) && <small>（已从项目日期移除）</small>}</label>)}</div>
      {removedDates.length > 0 && <p>原选择包含已移除日期：{removedDates.join('、')}。原请求仍保留；重新编辑时请取消这些日期或选择现有日期。</p>}
      {!dates.length && <p>尚未设置项目日期，可先保留晚次待定；关闭后在住宿页添加日期。</p>}
      <div className="planner-room-arrangement-search"><input ref={search} type="search" aria-label="搜索住宿宾客" placeholder="搜索姓名 / 户名 / 分组 / 电话" value={query} onChange={e => setQuery(e.target.value)} className="w-full" /></div>
      <div className="planner-room-arrangement-guests">{matches.map(g => {
        const assigned = !!stayInRoom(g, room.id), selected = form.guestIds.includes(g.id)
        return <label key={g.id} className="planner-room-guest-row flex gap-2 items-center py-2 border-b">
          <input type="checkbox" checked={assigned || selected} disabled={assigned}
            onChange={() => change({ ...form, guestIds: selected ? form.guestIds.filter(id => id !== g.id) : [...form.guestIds, g.id] })} />
          <span className="min-w-0 flex-1"><span>{g.name}</span><small className="ml-2 text-gray-500">{g.group}</small>{g.attendance === 'confirmed' && <small className="ml-2 text-emerald-600 inline-block whitespace-nowrap">已确认</small>}{(g.attendance === 'declined' || g.stayNeed === 'not_needed') && <small className="block text-gray-500">{g.attendance === 'declined' ? '不出席，仍可安排住宿' : '原不需要住宿'}</small>}</span>
          <span className="planner-room-guest-action">{assigned ? '已安排' : selected ? '已选择' : g.roomId ? '另安排晚次' : '安排入住'}</span>
        </label>
      })}</div>
      {room.reservedGuestIds && <p className="text-xs text-gray-500">此套房仅限预留入住人。</p>}
      {!recovered && dateConflicts.length > 0 && <p role="alert">{dateConflicts.map(guest => guest.name).join('、')}所选晚次已在其他房间。移入会转移这些晚次，其余晚次保留。</p>}
      {!matches.length && <p>全名单没有匹配宾客。请核对搜索内容。</p>}
    </fieldset>
    <p role="status" className="text-xs text-gray-500">{message}</p>
    {dirty.current && <button disabled={busy} onClick={() => change(form)}>重试本机保存</button>}
    {saved.length > 0 && <details><summary>恢复房间安排草稿（{saved.length}）</summary>{saved.map(d => <button key={d.id} disabled={busy} onClick={() => void recover(d)}>{new Date(d.updatedAt).toLocaleString('zh-CN')}</button>)}</details>}
    <button className="planner-room-arrangement-confirm" disabled={!ready || busy || (!count && !frozen)}
      onClick={() => void submit(movingNights)}>{frozen ? '核对原提交' : movingNights ? '移入所选晚次' : '确认整批安排'}</button>
  </section></FusionDialog>
}
