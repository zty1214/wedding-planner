import GuestStayDialog from '../fusion/GuestStayDialog'
import FusionGuestForm from '../fusion/FusionGuestForm'
import { guestStays } from '../fusion/guestStays'
import FusionFieldEditor from '../fusion/FusionFieldEditor'
import { RepositoryContext } from '../fusion/RepositoryContext'
import { useState, useRef, useContext } from 'react'
import { useAllGroups, useWeddingStore } from '../fusion/PageContext'
import { TABLE_PRESETS, type Guest } from '../types'
import SeatList from '../components/seating/SeatList'
import SeatingCanvas from '../components/seating/SeatingCanvas'
import { Download, Plus, Trash2, X, UserPlus, Pencil, Search } from 'lucide-react'
import { ExportContext } from '../fusion/ExportContext'
import { exportSeatingChart } from '../utils/exportSeatingChart'

export default function SeatingPage() {
  const fusion = useContext(RepositoryContext)
  const groups = useAllGroups()
  const { tables, guests, rooms, addTable, removeTable, updateTable, assignGuestToTable, insertSeat, resizeTable, updateGuest, mainStagePos, projectTitle } = useWeddingStore()
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null)
  const [showAssign, setShowAssign] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [targetSeat, setTargetSeat] = useState<number | null>(null)
  const [stayId, setStayId] = useState<string | null>(null)
  const stayGuest = guests.find(g => g.id === stayId)
  const panel = useRef<HTMLDivElement>(null)
  const assignArea = useRef<HTMLDivElement>(null)
  const [editingLabel, setEditingLabel] = useState(false)
  const [labelDraft, setLabelDraft] = useState('')
  const [query, setQuery] = useState('')
  const stageRef = useRef<any>(null)
  // 画布视口状态（缩放到 SeatingPage 以便新增桌子时定位到视野中心）
  const [viewport, setViewport] = useState({ scale: 1, x: 0, y: 0, width: 800, height: 600 })

  const selectedTable = tables.find((t) => t.id === selectedTableId)
  const tableGuests = guests
    .filter((g) => g.tableId === selectedTableId)
    .sort((a, b) => (a.seatIndex ?? 0) - (b.seatIndex ?? 0))
  const unassignedGuests = guests.filter((g) => !g.tableId && g.attendance !== 'declined')

  const occupied = new Set(tableGuests.map(g => g.seatIndex))
  const capacity = selectedTable?.seats ?? 0
  const freeSeats = Array.from({ length: capacity }, (_, i) => (i + (targetSeat ?? 0)) % capacity).filter(i => !occupied.has(i))
  const targetLost = (!!selectedTableId && !selectedTable) || (targetSeat !== null && freeSeats[0] !== targetSeat)
  const stayLabel = (guest: Guest) => guestStays(guest).map(stay =>
    rooms.find(r => r.id === stay.roomId)?.label).filter(Boolean).join('、')
  const search = query.trim().toLocaleLowerCase()
  const alreadyListed = search ? guests.filter(g => g.name.trim().toLocaleLowerCase() === search) : []
  const matches = unassignedGuests.filter(g => [g.name, g.group, g.household?.name ?? '', g.phone ?? ''].some(value => value.toLocaleLowerCase().includes(search)))

  function selectTable(id: string | null) {
    if (adding) {
      if (id) {
        setSelectedTableId(id)
        setTargetSeat(null)
      }
      return
    }
    if (id !== selectedTableId) {
      setQuery('')
      setTargetSeat(null)
      setShowAssign(false)
      setAdding(false)
      panel.current?.scrollTo(0, 0)
      setEditingLabel(false)
    }
    setSelectedTableId(id)
  }

  function openSeat(tableId: string, index: number) {
    selectTable(tableId)
    setTargetSeat(index)
    if (adding) return
    setShowAssign(true)
    setQuery('')
    setAdding(false)
    requestAnimationFrame(() => assignArea.current?.scrollIntoView({ block: 'nearest' }))
  }

  function startAdding(name = '') {
    if (adding) return
    setNewName(name)
    if (selectedTable && !freeSeats.length) selectTable(null)
    setAdding(true)
    setShowAssign(false)
    panel.current?.scrollTo(0, 0)
  }

  function finishAdding() {
    setAdding(false)
    setTargetSeat(null)
    setQuery('')
  }

  const handleAddTable = (seats: number) => {
    // 在当前视野中心生成新桌子，避免添加到看不见的地方
    const centerX = (viewport.width / 2 - viewport.x) / viewport.scale
    const centerY = (viewport.height / 2 - viewport.y) / viewport.scale
    // 加一点随机偏移避免完全重叠
    const jitter = (tables.length % 5) * 30
    addTable(seats, centerX + jitter, centerY + jitter)
  }

  const openExport = useContext(ExportContext)
  const handleExport = () => {
    if (openExport) { openExport('seating'); return }
    const stage = stageRef.current
    if (!stage || tables.length === 0) return

    const getR = (seats: number) => TABLE_PRESETS.find((p) => p.seats === seats)?.radius ?? 60
    const margin = 100
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    tables.forEach((t) => {
      const r = getR(t.seats) + 45
      minX = Math.min(minX, t.x - r); minY = Math.min(minY, t.y - r)
      maxX = Math.max(maxX, t.x + r); maxY = Math.max(maxY, t.y + r)
    })
    // 纳入主舞台
    const msx = mainStagePos?.x ?? viewport.width / 2
    const msy = mainStagePos?.y ?? 40
    minX = Math.min(minX, msx - 140); maxX = Math.max(maxX, msx + 140)
    minY = Math.min(minY, msy); maxY = Math.max(maxY, msy + 60)

    const contentW = maxX - minX + margin * 2
    const contentH = maxY - minY + margin * 2
    const scale = Math.min(viewport.width / contentW, viewport.height / contentH, 1.5)
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2

    const original = viewport
    const pixelRatio = 3
    // 先适配到内容，等渲染完成后导出合成高清图（含侧边信息面板），再恢复原视图
    setViewport({
      ...viewport,
      scale,
      x: viewport.width / 2 - cx * scale,
      y: viewport.height / 2 - cy * scale,
    })

    setTimeout(() => {
      const stageDataUrl = stage.toDataURL({ pixelRatio })
      const seated = guests.filter((g) => g.tableId).length
      const confirmed = guests.filter((g) => g.status === 'confirmed').length
      exportSeatingChart({
        stageDataUrl,
        chartWidth: viewport.width,
        chartHeight: viewport.height,
        pixelRatio,
        title: projectTitle,
        stats: {
          tables: tables.length,
          seats: tables.reduce((sum, t) => sum + t.seats, 0),
          seated,
          confirmed,
        },
        filename: `座位图_${new Date().toLocaleDateString('zh-CN')}.png`,
      })
      setViewport(original)
    }, 200)
  }

  const handleAssign = (guestId: string) => {
    if (!selectedTable) return
    if (targetLost || !freeSeats.length) return
    void Promise.resolve(assignGuestToTable(guestId, selectedTable.id, freeSeats[0])).then(saved => {
      if (saved !== false) setTargetSeat(null)
    })
  }

  const handleUnassign = (guestId: string) => {
    assignGuestToTable(guestId, null, null)
  }

  const handleToggleConfirm = (guestId: string, currentStatus: string) => {
    updateGuest(guestId, { status: currentStatus === 'confirmed' ? 'assigned' : 'confirmed' })
  }

  const handleSaveLabel = () => {
    if (selectedTable && labelDraft.trim()) {
      updateTable(selectedTable.id, { label: labelDraft.trim() })
    }
    setEditingLabel(false)
  }

  function changeCapacity(seats: number) {
    if (!selectedTable || seats === selectedTable.seats) return
    const overflow = tableGuests.slice(seats)
    if (overflow.length && !window.confirm(`改为 ${seats} 人桌后，排在最后的 ${overflow.length} 位宾客（${overflow.map(g => g.name).join('、')}）将移回待分配，出席状态保留。确认调整？`)) return
    resizeTable(selectedTable.id, seats)
  }

  return (
    <div className={`${fusion ? 'planner-page ' : ''}h-full min-h-0 min-w-0 relative flex flex-col md:flex-row`}>
      {fusion ? <div className="planner-seating-tools md:hidden shrink-0 bg-white border-b p-2 flex gap-2" aria-label="排座工具">
        <select aria-label="添加桌子" value="" onChange={e => { if (e.target.value) handleAddTable(Number(e.target.value)) }} className="border rounded text-sm">
          <option value="">添加桌子</option>{TABLE_PRESETS.map(preset => <option key={preset.seats} value={preset.seats}>{preset.seats}人桌</option>)}
        </select>
        <select aria-label="选择桌子" value={selectedTableId ?? ''} onChange={e => selectTable(e.target.value || null)} className="border rounded min-w-0 flex-1 text-sm">
          <option value="">选桌安排 · {tables.length}桌</option>
          {tables.map(table => <option key={table.id} value={table.id}>{table.label} · {guests.filter(g => g.tableId === table.id).length}/{table.seats}人</option>)}
        </select>
        <button className="shrink-0 px-2 rounded-lg bg-[#a44861] text-white" onClick={() => startAdding()}
          aria-label="新增宾客"><UserPlus size={18} /></button>
      </div> : (
      <div className="md:hidden shrink-0 bg-white border-b p-2 space-y-2" aria-label="排座工具">
        <div className="flex flex-wrap gap-2">
          {TABLE_PRESETS.map(preset => <button key={preset.seats} onClick={() => handleAddTable(preset.seats)} className="border rounded px-3 py-2 text-sm">添加{preset.seats}人桌</button>)}
        </div>
        <div className="flex gap-2 items-center">
          <select aria-label="选择桌子" value={selectedTableId ?? ''} onChange={e => selectTable(e.target.value || null)} className="border rounded px-2 py-2 min-w-0 flex-1 text-sm">
            <option value="">选择桌子安排宾客（{tables.length} 桌）</option>
            {tables.map(table => <option key={table.id} value={table.id}>{table.label} · {guests.filter(g => g.tableId === table.id).length}/{table.seats} 人</option>)}
          </select>
          <button disabled={!tables.length} onClick={handleExport} className="border rounded px-3 py-2 text-sm disabled:opacity-40">导出 PNG</button>
        </div>
      </div>
      )}
      {/* Left panel */}
      <div className="hidden md:flex w-52 bg-white border-r border-gray-100 p-4 flex-col shrink-0 overflow-y-auto">
        {fusion && <button onClick={() => startAdding()} className="mb-5 shrink-0 flex items-center justify-center gap-2 rounded-lg py-2 text-sm font-medium text-white bg-[#a44861] hover:bg-[#87384f]">
          <UserPlus size={16} /> 新增宾客
        </button>}
        <h3 className="text-sm font-semibold text-gray-700 mb-3">添加桌子</h3>
        <div className="space-y-2">
          {TABLE_PRESETS.map((preset) => (
            <button
              key={preset.seats}
              onClick={() => handleAddTable(preset.seats)}
              className="w-full flex items-center gap-3 p-2 rounded-lg border border-gray-200 hover:border-[#f0c4d0] hover:bg-[#fdf5f7] transition-colors group"
            >
              <div className="w-9 h-9 shrink-0 rounded-full border-2 border-gray-300 group-hover:border-[#d4728a] flex items-center justify-center text-xs text-gray-500 group-hover:text-[#d4728a] transition-colors">
                {preset.seats}人
              </div>
              <div className="text-left">
                <div className="text-sm font-medium text-gray-700">{preset.label}</div>
                <div className="sr-only">点击添加到画布</div>
              </div>
              <Plus className="w-4 h-4 ml-auto text-gray-300 group-hover:text-[#d4728a]" />
            </button>
          ))}
        </div>

        <div className="mt-6 pt-4 border-t border-gray-100">
          <h3 className="text-sm font-semibold text-gray-700 mb-2">统计</h3>
          <div className="text-xs text-gray-500 space-y-1">
            <div>桌数：{tables.length} 桌</div>
            <div>总座位：{tables.reduce((s, t) => s + t.seats, 0)} 个</div>
            <div>已入座：{guests.filter((g) => g.tableId).length} 人</div>
            <div>已确认：{guests.filter((g) => g.status === 'confirmed').length} 人</div>
            <div>待分配：{unassignedGuests.length} 人</div>
          </div>
        </div>

        {/* Legend */}
        <div className="mt-4 pt-4 border-t border-gray-100">
          <h3 className="text-xs font-semibold text-gray-500 mb-2">图例</h3>
          <div className="space-y-1.5 text-xs text-gray-500">
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded-full bg-[#f7f6f5] border border-[#ddd9d5]" />
              空位
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded-full bg-[#fdf5f7] border border-[#f0c4d0]" />
              已分配待确认
            </div>
            <div className="flex items-center gap-2">
              <span className="w-4 h-4 rounded-full bg-[#d4728a] border border-[#b85a72]" />
              确认出席
            </div>
          </div>
        </div>

        {fusion && <p className="text-xs text-gray-500 my-4 leading-5">点空位安排宾客，拖动换座。右键宾客可安排住宿。</p>}
        <button
          onClick={handleExport}
          disabled={tables.length === 0}
          className="mt-auto flex items-center justify-center gap-2 px-4 py-2.5 bg-[#d4728a] text-white rounded-lg text-sm font-medium hover:bg-[#b85a72] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <Download className="w-4 h-4" /> 导出 PNG
        </button>
      </div>

      {/* Canvas */}
      <SeatingCanvas
        selectedTableId={selectedTableId}
        targetSeat={targetSeat}
        panelOpen={!!selectedTable || adding}
        onSelectTable={selectTable}
        onEmptySeat={fusion ? openSeat : undefined}
        onGuestStay={fusion ? setStayId : undefined}
        stageRef={stageRef}
        viewport={viewport}
        onViewportChange={setViewport}
      />

      {/* Right panel */}
      {fusion && stayGuest && <GuestStayDialog key={stayGuest.id} guest={stayGuest} onClose={() => setStayId(null)} />}
      {(selectedTable || adding) && (
        <div ref={panel} className="absolute inset-x-0 bottom-0 z-30 max-h-[70%] md:left-52 lg:inset-y-0 lg:left-auto lg:right-0 lg:max-h-full lg:w-72 bg-white border border-gray-100 p-4 flex flex-col shrink-0 overflow-y-auto shadow-lg lg:shadow-none">
          {adding && fusion ? <div className="space-y-4">
            <h3 className="font-semibold">新增一户宾客</h3>
            <label className="grid gap-1 text-sm">安排到
              <select value={selectedTableId ?? ''} className="min-w-0 border" onChange={e => {
                setSelectedTableId(e.target.value || null)
                setTargetSeat(null)
              }}>
                <option value="">仅加入名单，稍后排座</option>
                {tables.map(t => <option key={t.id} value={t.id}>{t.label} · 余 {t.seats - guests.filter(g => g.tableId === t.id).length} 座</option>)}
              </select>
            </label>
            {targetLost && <p role="alert">原座位已变化，请重新选座。</p>}
            <div className="seat-entry">
              <FusionGuestForm key={fusion.getSnapshot().snapshot?.dataEpoch} initialName={newName} groups={groups} focusOnOpen onClose={finishAdding}
                seating={selectedTableId ? { tableId: selectedTableId, seats: targetLost ? [] : freeSeats } : undefined} />
            </div>
          </div> : selectedTable && <>
          {/* Table name - editable */}
          <div className="sticky top-0 z-10 bg-white flex items-center justify-between mb-4 py-1 shrink-0">
            {fusion ? <FusionFieldEditor key={selectedTable.id} kind="table" entityId={selectedTable.id} label="桌名" value={selectedTable.label} /> : editingLabel ? (
              <input
                value={labelDraft}
                onChange={(e) => setLabelDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSaveLabel()}
                onBlur={handleSaveLabel}
                autoFocus
                className="text-sm font-semibold text-gray-800 border-b border-[#f0c4d0] outline-none px-1 py-0.5 w-24"
              />
            ) : (
              <button
                onClick={() => { setLabelDraft(selectedTable.label); setEditingLabel(true) }}
                className="flex items-center gap-1.5 text-sm font-semibold text-gray-700 hover:text-[#d4728a] transition-colors group"
              >
                {selectedTable.label}
                <Pencil className="w-3 h-3 text-gray-300 group-hover:text-[#d4728a]" />
              </button>
            )}
            <div className="flex gap-1">
              <button
                onClick={() => { if (confirm(`删除“${selectedTable.label}”？桌上 ${tableGuests.length} 位宾客将移出座位，宾客记录和住宿安排保留。`)) removeTable(selectedTable.id) }}
                className="p-1.5 text-gray-400 hover:text-red-500 transition-colors"
                title="删除此桌"
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                onClick={() => selectTable(null)}
                aria-label="关闭桌子详情"
                className="p-1.5 text-gray-400 hover:text-gray-600 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <label className="flex items-center justify-between mb-2 text-sm text-gray-700">
            桌子人数
            <select value={selectedTable.seats} onChange={e => changeCapacity(Number(e.target.value))}
              className="border rounded px-2 py-1 bg-white">
              {[...new Set([...TABLE_PRESETS.map(p => p.seats), selectedTable.seats])].sort((a, b) => a - b).map(n =>
                <option key={n} value={n}>{n} 人桌</option>)}
            </select>
          </label>
          <div className="text-xs text-gray-500 mb-3">
            {selectedTable.seats} 人桌 · 已坐 {tableGuests.length} 人 · 已确认 {tableGuests.filter(g => g.status === 'confirmed').length} 人
          </div>

          <div ref={assignArea} className="flex gap-2 mb-3 shrink-0">
            <button aria-expanded={showAssign} onClick={() => { setShowAssign(!showAssign); setQuery(''); setTargetSeat(null) }}
              disabled={!showAssign && (!freeSeats.length || !unassignedGuests.length)}
              className="flex-1 border border-[#f0c4d0] text-[#a44861] rounded-lg text-sm disabled:opacity-50">
              {showAssign ? '收起待分配宾客' : '分配宾客'}
            </button>
            {fusion && <button onClick={() => startAdding()} disabled={!freeSeats.length} className="px-3 flex items-center gap-1 rounded-lg bg-[#a44861] text-white text-sm disabled:opacity-50">
              <UserPlus size={15} /> 新增入座
            </button>}
          </div>
          {showAssign && !freeSeats.length && <p role="status" className="text-sm">此桌已满，请选择其他桌子。</p>}
          {showAssign && targetSeat !== null && <p className="mb-2 text-sm text-[#87384f]" role="status">
            {targetLost ? '该座位已变化，请重新选座。' : `正在安排第 ${targetSeat + 1} 座`}
          </p>}
          {/* Unassigned list */}
          {showAssign && !targetLost && freeSeats.length > 0 && unassignedGuests.length > 0 && (
            <div className="shrink-0 mb-3">
              <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-2 mb-2">
                <Search size={15} className="text-gray-400" />
                <input type="search" autoFocus value={query} onChange={e => setQuery(e.target.value)}
                  aria-label="搜索待分配宾客" placeholder="姓名、户名、分组或电话" className="min-w-0 flex-1 py-2 text-sm bg-transparent" />
              </label>
              <div className="space-y-1 overflow-y-auto max-h-60">
                {matches.map((g) => (
                  <button
                    key={g.id}
                    onClick={() => handleAssign(g.id)}
                    className="w-full text-left px-3 py-2 rounded-lg text-sm text-gray-700 hover:bg-[#fdf5f7] transition-colors flex items-center gap-2"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f0c4d0]" />
                    {g.name}
                    <span className="text-xs text-gray-400 ml-auto">{g.group}</span>
                  </button>
                ))}
                {matches.length === 0 && (
                  <div className="text-xs text-gray-500 py-2">
                    <p>没有匹配的待分配宾客</p>
                    {alreadyListed.map(g => <p key={g.id} className="mt-1">{g.name} · {g.tableId
                      ? `${tables.find(t => t.id === g.tableId)?.label} 第 ${(g.seatIndex ?? 0) + 1} 座` : '已登记不出席'}</p>)}
                    {fusion && search && !alreadyListed.length &&
                      <button className="text-[#a44861] break-all" onClick={() => startAdding(query.trim())}><Plus size={14} className="inline" /> 新增「{query.trim()}」并入座</button>}
                  </div>
                )}
              </div>
            </div>
          )}
          {showAssign && !unassignedGuests.length && !!freeSeats.length && <p className="text-sm mb-3">没有待分配宾客，可直接新增入座。</p>}
          <p className="text-xs text-gray-500 mb-1">拖到行间调序{fusion && ' · 点床位图标安排住宿'}</p>
          <SeatList key={selectedTable.id} seats={selectedTable.seats} guests={tableGuests}
            onInsert={(id, index) => insertSeat(selectedTable.id, id, index)}
            onStay={fusion ? setStayId : undefined} stayLabel={stayLabel}
            onEmpty={fusion ? index => openSeat(selectedTable.id, index) : undefined}
            onConfirm={handleToggleConfirm} onRemove={handleUnassign} />
          </>}
        </div>
      )}
    </div>
  )
}
