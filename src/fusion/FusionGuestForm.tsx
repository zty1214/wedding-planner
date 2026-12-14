import { usePendingInputGuard } from './PendingInputGuard'
import { householdMembers, singleMemberName } from './households'
import { MAX_GUEST_ROWS } from './guestRoster'
import { handoffForm } from './formHandoff'
import { useContext, useEffect, useEffectEvent, useRef, useState } from 'react'
import { RepositoryContext } from './RepositoryContext'
import { openGuestDraftVault, guestDraftCommand } from './guestDrafts'
import type { GuestDraft, GuestDraftVault } from './guestDrafts'

type Props = {
  groups: string[]
  onAddGroup?: () => void
  guestId?: string
  onClose?: () => void
  focusOnOpen?: boolean
  initialName?: string
  seating?: { tableId: string; seats: number[] }
}

export default function FusionGuestForm({ groups, onAddGroup, guestId, onClose, focusOnOpen = false, initialName, seating }: Props) {
  const repo = useContext(RepositoryContext)!
  const input = useRef<HTMLInputElement>(null)
  const submission = useRef<Promise<void> | null>(null)
  const initial = useRef(repo.getSnapshot().snapshot)
  const original = guestId ? initial.current?.data.guests[guestId] : undefined
  const vault = useRef<GuestDraftVault | null>(null)
  const active = useRef<GuestDraft | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const saveSequence = useRef(0)
  const failed = useRef(false), submitting = useRef(false)
  usePendingInputGuard(failed)
  const [form, setForm] = useState(() => {
    const single = original?.household && initial.current && householdMembers(initial.current.data, original.household.id).length === 1
    return { count: '1', name: single ? singleMemberName(original) : original?.name ?? '', group: original?.group ?? groups[0] ?? '', phone: original?.phone ?? '' }
  })
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<GuestDraft[]>([]), [message, setMessage] = useState('正在读取本机宾客草稿…')
  useEffect(() => {
    let stopped = false
    let opened: GuestDraftVault | null = null
    void openGuestDraftVault().then(async value => {
      if (stopped) { value.close(); return }
      opened = value; vault.current = value
      const drafts = await value.list(repo.projectId)
      if (!stopped) { setSaved(drafts); setReady(true); setMessage('') }
    }).catch(() => { if (!stopped) setMessage('无法读取本机草稿，请保留页面并重试。') })
    const warn = (e: BeforeUnloadEvent) => { if (failed.current) { e.preventDefault(); e.returnValue = '' } }
    const guard = (event: MouseEvent) => {
      if (failed.current && event.target instanceof Element && event.target.closest('a, [data-guest-form-switch]')) {
        event.preventDefault(); event.stopPropagation(); setMessage('输入尚未成功保存到本机，请先复制留存再离开。')
      }
    }
    document.addEventListener('click', guard, true)
    window.addEventListener('beforeunload', warn)
    return () => { stopped = true; window.removeEventListener('beforeunload', warn); document.removeEventListener('click', guard, true); void Promise.allSettled([queue.current, submission.current]).then(() => { opened?.close(); if (vault.current === opened) vault.current = null }) }
  }, [repo])
  useEffect(() => {
    if (ready && focusOnOpen) { input.current?.scrollIntoView({ block: 'center' }); input.current?.focus() }
  }, [ready, focusOnOpen])
  function change(patch: Partial<typeof form>) {
    if (!ready || submitting.current || active.current?.handoff) return
    const value = { ...form, ...patch }; setForm(value)
    const epoch = initial.current?.dataEpoch
    if (!epoch) return
    if (!active.current) active.current = { ...value, id: crypto.randomUUID(), entityId: guestId ?? crypto.randomUUID(), ...(guestId ? { guestRevision: original?.revision ?? -1 } : {}), projectId: repo.projectId, dataEpoch: epoch, revision: -1, updatedAt: new Date().toISOString() }
    const sequence = ++saveSequence.current
    failed.current = true; setMessage('正在保存宾客草稿到本机…')
    queue.current = queue.current.then(async () => {
      const current = active.current!
      try {
        active.current = await vault.current!.save({ ...current, ...value, updatedAt: new Date().toISOString() }, current.revision < 0 ? null : current.revision)
        if (sequence !== saveSequence.current) return
        failed.current = false; setMessage(current.guestRevision === undefined ? '宾客草稿已保存在本机，尚未添加到共享名单。' : '宾客修改已保存在本机，尚未更新共享名单。')
      } catch { failed.current = true; setMessage('本机保存失败，输入仍在此处；请复制留存，不要关闭或刷新。') }
    })
  }
  const prefill = useEffectEvent((name: string) => {
    if (!active.current) change({ name })
  })
  useEffect(() => {
    if (ready && initialName) prefill(initialName)
  }, [ready, initialName])
  async function recover(draft?: GuestDraft) {
    if (submitting.current) return
    submitting.current = true; setBusy(true)
    try {
      await queue.current
      if (failed.current) { setMessage('当前输入尚未成功保存，请先复制留存。'); return }
      setSaved(await vault.current!.list(repo.projectId))
      active.current = draft ? structuredClone(draft) : null
      setForm(draft ? { count: draft.count ?? '1', name: draft.name, group: draft.group, phone: draft.phone } : { count: '1', name: '', group: groups[0] ?? '', phone: '' })
      setMessage(draft?.handoff ? '原提交已冻结，可能已进入队列或同步成功。请点击核对原提交；新的修改请重新打开当前记录编辑。' : draft ? '已载入本机草稿，请核对后提交；不会自动同步。' : '原草稿留在本机，可以开始填写另一位宾客。')
    } catch { setMessage('无法切换草稿，当前输入保留，请重试。') }
    finally { submitting.current = false; setBusy(false) }
  }
  function submit() {
    if (submission.current) return submission.current
    const task = submitDraft().finally(() => { submission.current = null })
    submission.current = task
    return task
  }
  const editing = active.current ? active.current.guestRevision !== undefined : !!guestId
  const count = Number(form.count)
  const insufficient = seating && !editing && !active.current?.handoff && count > seating.seats.length
  const valid = !insufficient && !!form.name.trim() && (editing || (Number.isSafeInteger(count) && count >= 1 && count <= MAX_GUEST_ROWS))
  async function submitDraft() {
    if (!ready || submitting.current || !valid) return
    submitting.current = true; setBusy(true)
    try {
      await queue.current
      const draft = active.current, snapshot = repo.getSnapshot().snapshot
      if (failed.current || !draft || !snapshot) return
      if (!draft.handoff && (await repo.readDrafts()).some(item => ['guest.add', 'guest.update'].includes(item.command.type) && (item.command.payload as { id?: string })?.id === draft.entityId)) { setMessage('这份草稿已有待确认请求，请先处理本机命令草稿。'); return }
      let request = draft
      if (seating && !draft.handoff && !editing) {
        const table = snapshot.data.tables[seating.tableId]
        const seats = seating.seats.slice(0, count)
        if (!table || seats.length !== count || Object.values(snapshot.data.guests).some(g =>
          g.tableId === table.id && g.seatIndex !== null && seats.includes(g.seatIndex))) {
          setMessage('座位已变化，请重新选座。')
          return
        }
        request = { ...draft, seating: { tableId: table.id, seats, revision: table.revision } }
      }
      const handed = await handoffForm(request, repo, () => guestDraftCommand(request, snapshot),
        (value, expected) => vault.current!.save(value, expected), value => { active.current = value }, 'local')
      if (!handed) { setMessage('尚未完成交接，原提交已冻结在本机；可点击核对原提交重试。'); return }
      try { await vault.current!.remove(handed) } catch { setMessage('请求已交接，但表单清理失败。请点击核对原提交；不会重复添加。'); return }
      active.current = null; setForm({ count: '1', name: '', phone: '', group: form.group })
      setSaved(await vault.current!.list(repo.projectId)); setMessage(repo.getSnapshot().status === 'synced' ? (editing ? '宾客资料已保存。' : '已添加，可继续填写下一户。') : '请求已存本机，云端结果请查看顶部。')
      if (onClose) onClose()
      else requestAnimationFrame(() => input.current?.focus({ preventScroll: true }))
    } catch { setMessage('操作未完成，表单保留；请核对本机草稿与共享名单后重试。') } finally { submitting.current = false; setBusy(false) }
  }
  async function close() {
    if (submitting.current) return
    submitting.current = true; setBusy(true)
    try {
      await queue.current
      if (failed.current) { setMessage('输入尚未保存在本机，请先复制留存。'); return }
      onClose?.()
    } finally { submitting.current = false; setBusy(false) }
  }
  return <div className="space-y-2">
    <form aria-label={editing ? '修改宾客资料' : '添加一户宾客'} onSubmit={e => { e.preventDefault(); void submit() }} className="flex items-end gap-3 flex-wrap">
      <label className="grid gap-1 text-sm">{editing ? '姓名' : '姓名或户名'}
        <input ref={input} aria-label="宾客姓名" placeholder={editing ? '宾客姓名' : '例如：王敏'} disabled={!ready || busy || !!active.current?.handoff} value={form.name} onChange={e => change({ name: e.target.value })} className="border rounded px-3 py-2" />
      </label>
      {!editing && <label className="grid gap-1 text-sm">人数
        <input type="number" min="1" max={MAX_GUEST_ROWS} step="1" required value={form.count}
          disabled={!ready || busy || !!active.current?.handoff} onChange={e => change({ count: e.target.value })} className="w-20 border rounded px-3 py-2" />
      </label>}
      <label className="grid gap-1 text-sm">分组
        <select aria-label="宾客分组" disabled={!ready || busy || !!active.current?.handoff} value={form.group} onChange={e => change({ group: e.target.value })} className="border rounded px-3 py-2">
          {[...new Set([...groups, form.group])].map(group => <option key={group}>{group}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">{!editing && count > 1 ? '首位成员电话（选填）' : '电话（选填）'}
        <input aria-label="宾客电话" placeholder="手机号（选填）" disabled={!ready || busy || !!active.current?.handoff} value={form.phone} onChange={e => change({ phone: e.target.value })} className="border rounded px-3 py-2" />
      </label>
      <button type="submit" disabled={!ready || busy || !valid} className="bg-rose-500 text-white rounded px-3 py-2">{active.current?.handoff ? '核对原提交' : editing ? '保存修改' : seating ? '添加并入座' : '添加'}</button>
      {onAddGroup && <button type="button" disabled={busy} onClick={onAddGroup}>添加自定义类别</button>}
      {onClose ? <button type="button" data-editor-close disabled={busy} onClick={() => void close()}>{onAddGroup ? '保留草稿并关闭编辑' : '取消'}</button> : <button type="button" disabled={!ready || busy} onClick={() => void recover()}>保留草稿，填写下一户</button>}
    </form>
    {insufficient && <p role="alert">本桌只剩 {seating.seats.length} 个空位，请调整人数或换桌。</p>}
    {seating && !editing && !active.current?.handoff && count > 0 && !insufficient &&
      <p className="text-xs text-gray-500">入座安排 · 第 {seating.seats.slice(0, count).map(i => i + 1).join('、')} 座</p>}
    {!editing && valid && count > 1 && <p className="text-xs text-gray-500">成员姓名：{form.name.trim()}1、{count > 2 ? '…、' : ''}{form.name.trim()}{count}</p>}
    {message && <p role="status" className="text-sm text-amber-800">{message}</p>}
    {onAddGroup && saved.length > 0 && <details><summary>恢复本机宾客草稿（{saved.length}）</summary>{saved.map(draft => <button key={draft.id} disabled={busy || !ready} onClick={() => void recover(draft)} className="block p-2 text-left">{draft.name || '未命名宾客'} · {new Date(draft.updatedAt).toLocaleString('zh-CN')}</button>)}</details>}
  </div>
}
