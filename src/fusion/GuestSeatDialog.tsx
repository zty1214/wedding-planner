import { useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { Guest } from '../types'
import FusionDialog from './FusionDialog'
import { useWeddingStore } from './PageContext'

export default function GuestSeatDialog({ guest, onClose }: { guest: Guest; onClose(): void }) {
  const { guests, tables, assignGuestToTable } = useWeddingStore()
  const original = useRef(guest)
  const [tableId, setTableId] = useState(guest.tableId ?? '')
  const [seat, setSeat] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const options = tables.map(table => {
    const members = guests.filter(g => g.tableId === table.id)
    const family = guest.household && members.some(g => g.id !== guest.id && g.household?.id === guest.household?.id)
    return { table, members, family, free: table.seats - members.length }
  }).sort((a, b) => Number(!!b.family) - Number(!!a.family))
  const target = options.find(o => o.table.id === tableId)
  const current = tables.find(t => t.id === guest.tableId)
  const changed = guest.tableId !== original.current.tableId || guest.seatIndex !== original.current.seatIndex || guest.attendance === 'declined'
  const available = target && seat !== null && seat < target.table.seats && !target.members.some(g => g.seatIndex === seat)

  async function save() {
    if (busy || changed || !available || seat === null) return
    setBusy(true)
    if (await assignGuestToTable(guest.id, tableId, seat) === false) {
      setBusy(false)
      setError('未能保存，请重新核对空位和同步状态。')
    } else onClose()
  }

  return <FusionDialog label="安排座位" onClose={() => { if (!busy) onClose() }}>
    <section className="guest-arrangement space-y-4">
      <div className="flex justify-between items-start gap-3">
        <div>
          <h2>{guest.name} · 安排座位</h2>
          <p className="text-sm text-[#746870]">{current && guest.seatIndex !== null ? `当前在${current.label} · 第 ${guest.seatIndex + 1} 座` : '尚未排座'}</p>
        </div>
        <button type="button" aria-label="关闭座位安排" disabled={busy} onClick={onClose}><X size={18} /></button>
      </div>
      <label className="grid gap-2 text-sm">选择桌子
        <select className="border" value={tableId} disabled={busy || changed}
          onChange={e => { setTableId(e.target.value); setSeat(null); setError('') }}>
          <option value="" disabled>请选择有空位的桌子</option>
          {options.map(({ table, family, free }) => <option key={table.id} value={table.id} disabled={!free}>
            {table.label} · {free ? `余 ${free} 座` : '已满'}{family && ' · 同户在此'}
          </option>)}
        </select>
      </label>
      {!options.some(o => o.free) && <p>没有空位，请先到座位安排页添加桌子或调整桌子人数。</p>}
      {target && <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: target.table.seats }, (_, index) => {
          const occupant = target.members.find(g => g.seatIndex === index)
          return <button type="button" key={index} disabled={!!occupant || busy || changed}
            aria-pressed={seat === index && !occupant} onClick={() => { setSeat(index); setError('') }}>
            第{index + 1}座<span className="block text-xs">{occupant?.name ?? '空位'}</span>
          </button>
        })}
      </div>}
      {changed ? <p role="alert">宾客的座位或出席状态已变化，请关闭后重新核对。</p>
        : seat !== null && !available ? <p role="alert">该座位已变化，请重新选座。</p>
        : error && <p role="alert">{error}</p>}
      <button type="button" className="arrangement-save w-full" disabled={!available || changed || busy} onClick={save}>
        {busy ? '正在保存…' : available ? `安排到${target.table.label} · 第 ${seat! + 1} 座` : '请选择空位'}
      </button>
    </section>
  </FusionDialog>
}
