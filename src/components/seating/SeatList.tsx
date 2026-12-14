import { useRef, useState } from 'react'
import type { DragEvent, PointerEvent } from 'react'
import { BedDouble, GripVertical, X } from 'lucide-react'
import type { Guest } from '../../types'

type Props = {
  seats: number
  guests: Guest[]
  onInsert: (id: string, index: number) => void | Promise<boolean>
  onConfirm: (id: string, status: string) => void
  onRemove: (id: string) => void
  onStay?: (id: string) => void
  onEmpty?: (index: number) => void
  stayLabel?: (guest: Guest) => string
}

export default function SeatList({ seats, guests, onInsert, onConfirm, onRemove, onStay, onEmpty, stayLabel }: Props) {
  const list = useRef<HTMLDivElement>(null)
  const source = useRef<Guest | null>(null)
  const [gap, setGap] = useState<number | null>(null)

  function gapAt(y: number) {
    const rows = list.current!.children
    for (let i = 0; i < rows.length; i++) {
      const rect = rows[i].getBoundingClientRect()
      if (y < rect.top + rect.height / 2) return i
    }
    return rows.length
  }

  function clear() {
    source.current = null
    setGap(null)
  }

  function drop(boundary: number) {
    const original = source.current
    clear()
    if (!original || original.seatIndex === null) return
    if (!guests.some(g => g.id === original.id && g.seatIndex === original.seatIndex)) return
    const destination = boundary > original.seatIndex ? boundary - 1 : boundary
    if (destination !== original.seatIndex) onInsert(original.id, destination)
  }

  function over(e: DragEvent) {
    if (!source.current) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setGap(gapAt(e.clientY))
  }

  function touchGap(e: PointerEvent) {
    const target = document.elementFromPoint(e.clientX, e.clientY)
    return target && list.current?.contains(target) ? gapAt(e.clientY) : null
  }

  return <div ref={list} className="mb-4" onDragOver={over}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGap(null) }}
    onDrop={e => { e.preventDefault(); if (source.current) drop(gapAt(e.clientY)) }}>
    {Array.from({ length: seats }, (_, i) => {
      const guest = guests.find(g => g.seatIndex === i)
      const confirmed = guest?.status === 'confirmed'
      const line = gap === i || (gap === seats && i === seats - 1)
      return <div key={guest?.id ? `guest:${guest.id}` : `seat:${i}`} className="relative py-0.5">
        {line && <span aria-hidden className={`pointer-events-none absolute z-10 inset-x-0 h-0.5 bg-[#a44861] ${gap === seats ? 'bottom-0' : 'top-0'}`} />}
        <div draggable={!!guest}
          onDragStart={e => {
            if (!guest) return
            source.current = guest
            e.dataTransfer.effectAllowed = 'move'
            e.dataTransfer.setData('text/plain', guest.name)
          }}
          onDragEnd={clear}
          className={`flex items-center gap-1.5 px-2 py-1.5 rounded-lg border text-sm ${guest
            ? (confirmed ? 'bg-[#f9e8ed] border-[#f0c4d0] cursor-grab' : 'bg-[#fdf5f7] border-[#f5dde4] cursor-grab')
            : 'bg-gray-50 border-dashed border-gray-200'}`}>
          {guest && <button type="button" aria-label={`调整${guest.name}的座次`} title="拖动调整座次，也可使用上下方向键"
            className="touch-none cursor-grab text-gray-400 shrink-0" onKeyDown={async e => {
              if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return
              e.preventDefault()
              const dest = i + (e.key === 'ArrowUp' ? -1 : 1)
              if (dest >= 0 && dest < seats) {
                const handle = e.currentTarget
                if (await onInsert(guest.id, dest) === false) return
                requestAnimationFrame(() => {
                  if (handle.isConnected && document.activeElement === document.body) handle.focus()
                })
              }
            }}
            onPointerDown={e => {
              if (e.pointerType === 'mouse') return
              e.preventDefault()
              source.current = guest
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={e => {
              if (e.pointerType === 'mouse' || !source.current) return
              setGap(touchGap(e))
              const panel = list.current?.parentElement
              if (panel) {
                const rect = panel.getBoundingClientRect()
                if (e.clientY > rect.bottom - 36) panel.scrollTop += 12
                if (e.clientY < rect.top + 64) panel.scrollTop -= 12
              }
            }}
            onPointerUp={e => {
              if (e.pointerType === 'mouse' || !source.current) return
              const boundary = touchGap(e)
              if (boundary === null) clear()
              else drop(boundary)
            }} onPointerCancel={e => { if (e.pointerType !== 'mouse') clear() }}>
            <GripVertical className="w-4 h-5" />
          </button>}
          <span className="text-xs text-gray-400 w-4">{i + 1}</span>
          {guest ? <>
            <span className={`flex-1 min-w-0 [overflow-wrap:anywhere] font-medium ${confirmed ? 'text-[#a34d63]' : 'text-gray-700'}`}>
              {guest.name}
              {stayLabel && guest.roomId && <span className="block text-xs font-normal text-[#426791]">{stayLabel(guest)}</span>}
            </span>
            {onStay && <button type="button" className={`px-1 shrink-0 ${guest.roomId ? 'text-[#426791]' : 'text-gray-500'}`}
              onClick={() => onStay(guest.id)} aria-label={`为${guest.name}安排住宿`} title={stayLabel?.(guest) || '安排住宿'}>
              <BedDouble size={17} />
            </button>}
            <button onClick={() => onConfirm(guest.id, guest.status)}
              className={`px-2 py-0.5 rounded-full text-xs font-medium shrink-0 ${confirmed ? 'bg-[#d4728a] text-white' : 'bg-gray-100 text-gray-500'}`}>
              {confirmed ? '已确认' : '确认出席'}
            </button>
            <button onClick={() => onRemove(guest.id)} className="text-gray-400 hover:text-red-500 shrink-0" title="移除">
              <X className="w-3.5 h-3.5" />
            </button>
          </> : onEmpty ? <button className="text-left flex-1 text-gray-500" aria-label={`安排第${i + 1}座`} onClick={() => onEmpty(i)}>＋ 空位</button>
            : <span className="text-gray-300">空</span>}
        </div>
      </div>
    })}
  </div>
}
