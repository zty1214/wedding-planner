import FusionDialog from '../fusion/FusionDialog'
import FusionRoomArrangement from '../fusion/FusionRoomArrangement'
import FusionGuestDates from '../fusion/FusionGuestDates'
import FusionFieldEditor from '../fusion/FusionFieldEditor'
import { RepositoryContext } from '../fusion/RepositoryContext'
import { ExportContext } from '../fusion/ExportContext'
import { Fragment, useContext, useEffect, useMemo, useState } from 'react'
import { BedDouble, Bed, DoorOpen, Plus, Download, Trash2, Search, X, UserPlus, Pencil, CalendarPlus, Copy, ChevronDown } from 'lucide-react'
import { useWeddingStore, useFusionMode } from '../fusion/PageContext'
import { FUSION_ROOM_TYPES, roomCapacity, bedLabel, type FamilyBeds, type Guest, type Room } from '../types'
import { exportRoomsToExcel } from '../utils/exportRooms'
import { hotelReports } from '../utils/hotelGuestList'
import { formatNight } from '../utils/date'
import { guestStays, stayInRoom } from '../fusion/guestStays'
import { accommodationBilling, accommodationNight, accommodationTodos, roomOccupancy } from '../utils/accommodation'
import DatePicker from '../components/DatePicker'

const ALL = '全部'

function HotelRooms({ nights, selected, guestList, report: summary }: ReturnType<typeof hotelReports> & { nights: ReturnType<typeof accommodationBilling>['nights']; selected: string }) {
  const report = summary ? '酒店用房统计\n\n' + summary : ''
  const [expanded, setExpanded] = useState(false)
  const [copy, setCopy] = useState<{ text: string; manual: boolean } | null>(null)
  function beds(family: number, four: number) {
    return [family > four && `${bedLabel('mixed')} × ${family - four} 间`, four > 0 && `${bedLabel('double')} × ${four} 间`].filter(Boolean).join('，')
  }
  useEffect(() => {
    if (!copy || copy.manual) return
    const timer = setTimeout(() => setCopy(null), 2500)
    return () => clearTimeout(timer)
  }, [copy])
  async function copyReport(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopy({ text, manual: false })
    } catch { setCopy({ text, manual: true }) }
  }
  return <div className="w-full min-w-0 space-y-2 border-b border-gray-100 pb-3">
    <div className="flex flex-wrap items-center gap-1.5">
      <h3 className="mr-auto font-semibold">
        <span className={report ? 'hidden md:inline' : ''}>酒店用房统计</span>
        {report && <button type="button" className="flex items-center gap-1 text-sm md:hidden" aria-expanded={expanded}
          aria-controls="hotel-summary" onClick={() => setExpanded(value => !value)}>
          {expanded ? '收起统计' : '预览统计'}<ChevronDown size={14} className={expanded ? 'rotate-180' : ''} />
        </button>}
      </h3>
      <button type="button" disabled={!report} onClick={() => copyReport(report)}
        title={report ? '复制全部日期的连住和单晚用房统计，不含姓名' : '请先分房并选择入住日期'}
        className="disabled:opacity-50 flex items-center gap-1 rounded-lg bg-[#f8edf0] px-2 sm:px-3 py-1.5 text-sm text-[#87384f]">
        <Copy size={15} /><span aria-live="polite">{copy?.text === report && !copy.manual ? '已复制' : '复制给酒店'}</span>
      </button>
      <button type="button" disabled={!guestList} onClick={() => copyReport(guestList)}
        title={guestList ? '复制全部日期的入住人姓名和房型' : '请先分房并选择入住日期'}
        className="flex items-center gap-1 rounded-lg bg-[#a44861] px-2 sm:px-3 py-1.5 text-sm text-white disabled:opacity-50">
        <Copy size={15} /><span aria-live="polite">{copy?.text === guestList && !copy.manual ? '名单已复制' : '复制入住名单'}</span>
      </button>
    </div>
    {report && <div id="hotel-summary" className={`${expanded ? 'block' : 'hidden'} md:block whitespace-pre-line rounded-lg bg-[#faf8f7] px-3 py-2 text-sm leading-6 tabular-nums`}>{summary}</div>}
    {copy?.manual && (copy.text === report || copy.text === guestList) && <label className="grid gap-1 text-xs">
      请手动复制以下{copy.text === report ? '用房统计' : '入住名单'}
      <textarea readOnly rows={5} value={copy.text} onFocus={event => event.target.select()} className="w-full border" />
    </label>}
    <h4 className="hidden pt-1 font-semibold md:block">每晚用房</h4>
    <div className="max-h-48 overflow-auto">
    <table aria-label="每晚用房" className="w-full text-center tabular-nums text-xs sm:text-sm">
      <thead className="sticky top-0 bg-[#f8f6f5] text-[#746870]">
        <tr><th scope="col" className="py-2 pl-1 text-left">入住日期</th>
          {['标间', '大床房', '套房', '亲子房', '合计'].map(label => <th key={label} scope="col">{label}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-[#eee7ea]">
        {nights.map(({ date, twin, king, suite, family, familyFour, total }) => <Fragment key={date}>
          <tr className={selected === date ? 'bg-[#f8edf0]' : ''}>
            <th scope="row" className="whitespace-nowrap py-2 pl-1 text-left font-medium">{date}</th>
            <td>{twin}</td><td>{king}</td><td>{suite}</td><td>{family}</td><td className="font-semibold text-[#87384f]">{total} 间</td>
          </tr>
          {family > 0 && <tr><td colSpan={6} className="text-left text-xs py-1.5 pl-1 text-[#326a62]">亲子房 · {beds(family, familyFour)}</td></tr>}
        </Fragment>)}
      </tbody>
    </table>
    </div>
    <p className="text-xs text-gray-500">含赠送房间，同房多人只计一间。未分房或晚次待定的安排不计入。</p>
  </div>
}

export default function AccommodationPage() {
  const fusion = useContext(RepositoryContext)
  const openExport = useContext(ExportContext)
  const rooms = useWeddingStore((s) => s.rooms)
  const guests = useWeddingStore((s) => s.guests)
  const stayDates = useWeddingStore((s) => s.stayDates)
  const twinGiftDate = useWeddingStore(s => s.twinGiftDate)
  const setTwinGift = useWeddingStore(s => s.setTwinGift)
  const clearGuestRoom = useWeddingStore(s => s.clearGuestRoom)
  const addRoom = useWeddingStore((s) => s.addRoom)
  const updateRoom = useWeddingStore((s) => s.updateRoom)
  const removeRoom = useWeddingStore((s) => s.removeRoom)
  const assignGuestToRoom = useWeddingStore((s) => s.assignGuestToRoom)
  const setGuestStayDates = useWeddingStore((s) => s.setGuestStayDates)
  const addStayDate = useWeddingStore((s) => s.addStayDate)
  const removeStayDate = useWeddingStore((s) => s.removeStayDate)

  const [selectedDate, setDateFilter] = useState<string>(ALL)
  const [typeFilter, setTypeFilter] = useState<string>(ALL)
  const [roomSearch, setRoomSearch] = useState('')
  const [roomSort, setRoomSort] = useState('type')
  const sortKey = fusion ? `planner-room-sort:${fusion.projectId}` : ''
  useEffect(() => {
    if (!sortKey) return
    try { const saved = localStorage.getItem(sortKey); setRoomSort(saved && ['type', 'number', 'original'].includes(saved) ? saved : 'type') } catch { setRoomSort('type') }
  }, [sortKey])
  function changeRoomSort(value: string) {
    setRoomSort(value)
    try { localStorage.setItem(sortKey, value) } catch { setRoomMessage('排序已切换，但此浏览器未能记住偏好。') }
  }
  const [pickerRoomId, setPickerRoomId] = useState<string | null>(null)
  const [editingRoomId, setEditingRoomId] = useState<string | null>(null)
  const [labelDraft, setLabelDraft] = useState('')
  const [addingDate, setAddingDate] = useState(false)
  const [creatingRoom, setCreatingRoom] = useState(false)
  const [roomMessage, setRoomMessage] = useState('')
  const [choosingBeds, setChoosingBeds] = useState(false)
  async function createRoom(type: Room['type'], beds?: FamilyBeds) {
    if (type === '亲子房' && !beds) { setChoosingBeds(true); return }
    setChoosingBeds(false)
    if (creatingRoom) return
    setCreatingRoom(true)
    try { const id = await addRoom(type, beds); if (typeof id === 'string') { setPickerRoomId(id); setRoomSearch(''); setTypeFilter(ALL); setRoomMessage('新房已保存在本机，取消安排后可在全部日期查看。') } else if (fusion) setRoomMessage('未能创建房间，请核对顶部状态与本机草稿后重试。') } finally { setCreatingRoom(false) }
  }

  const dateFilter = stayDates.includes(selectedDate) ? selectedDate : ALL
  const todos = useMemo(() => accommodationTodos(guests), [guests])

  // 某房间的入住人（按当前日期筛选）
  const occupantsOf = (room: Room): Guest[] => {
    const all = guests.filter(g => stayInRoom(g, room.id))
    if (dateFilter === ALL) return all
    return all.filter(g => stayInRoom(g, room.id)?.dates.includes(dateFilter))
  }

  const roomNeedle = roomSearch.trim().toLocaleLowerCase()
  const matchingStays = new Set<string>()
  if (roomNeedle) {
    for (const guest of guests) {
      if (![guest.name, guest.household?.name].some(name => name?.toLocaleLowerCase().includes(roomNeedle))) continue
      for (const stay of guestStays(guest)) {
        if (dateFilter === ALL || stay.dates.includes(dateFilter)) matchingStays.add(stay.roomId)
      }
    }
  }
  const visibleRooms = rooms.filter(room =>
    (typeFilter === ALL || room.type === typeFilter)
    && (!fusion || dateFilter === ALL || room.stayDates?.includes(dateFilter))
    && (!roomNeedle || room.label.toLocaleLowerCase().includes(roomNeedle) || matchingStays.has(room.id)))
  if (fusion && roomSort !== 'original') visibleRooms.sort((a, b) => {
    const type = roomSort === 'type' ? FUSION_ROOM_TYPES.indexOf(a.type) - FUSION_ROOM_TYPES.indexOf(b.type) : 0
    return type || a.label.localeCompare(b.label, 'zh-CN', { numeric: true })
  })
  const duplicateLabels = [...new Set(rooms.filter((room, index) => rooms.findIndex(other => other.label.trim() === room.label.trim()) !== index).map(room => room.label))]


  const stats = useMemo(() => {
    const king = rooms.filter((r) => r.type === '大床房').length
    const twin = rooms.filter((r) => r.type === '标间').length
    const stayed = guests.filter((g) => g.roomId).length
    const suite = rooms.filter(r => r.type === '套房').length
    return { king, twin, suite, family: rooms.filter(r => r.type === '亲子房').length, total: rooms.length, stayed }
  }, [rooms, guests])

  const nightStats = useMemo(() => dateFilter === ALL ? null : accommodationNight(rooms, guests, dateFilter), [dateFilter, rooms, guests])

  const reports = useMemo(() => hotelReports(rooms, guests, stayDates), [rooms, guests, stayDates])
  const billing = useMemo(() => accommodationBilling(rooms, guests, stayDates, twinGiftDate), [rooms, guests, stayDates, twinGiftDate])
  const handleExport = () => openExport ? openExport('rooms') : exportRoomsToExcel(rooms, guests, stayDates)

  const toggleNight = (g: Guest, date: string) => {
    const cur = g.stayDates || []
    const next = cur.includes(date) ? cur.filter((d) => d !== date) : [...cur, date]
    setGuestStayDates(g.id, next)
  }

  const startEditLabel = (room: Room) => {
    setEditingRoomId(room.id)
    setLabelDraft(room.label)
  }
  const commitLabel = async () => {
    if (editingRoomId && labelDraft.trim() && await updateRoom(editingRoomId, { label: labelDraft.trim() }) === false) return
    setEditingRoomId(null)
  }

  return (
    <div className={`${fusion ? 'planner-page planner-stay ' : ''}h-full [overflow-wrap:anywhere] overflow-y-auto`}>
      <div className="max-w-7xl mx-auto p-3 sm:p-6">
        {/* 顶部：标题 + 操作 */}
        <div className="planner-stay-heading flex items-center justify-between mb-4 flex-wrap gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-800">住宿安排</h2>
            <p className="text-sm text-gray-400 mt-0.5">{fusion ? '根据宾客安排房间，分别选择住宿时间，按连住和单晚汇总酒店用房。' : '为宾客安排房间，按个人住宿晚次统计用房；请先在名单中确认住宿需求'}</p>
          </div>
          <div className="planner-stay-actions flex flex-wrap items-center gap-2">
            {fusion && <select aria-label="添加房间" disabled={creatingRoom} value="" onChange={e => { if (e.target.value) void createRoom(e.target.value as Room['type']) }} className="md:hidden">
              <option value="">添加房间</option>{FUSION_ROOM_TYPES.map(type => <option key={type}>{type}</option>)}
            </select>}
            <button
              disabled={creatingRoom} onClick={() => void createRoom('大床房')}
              className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg border border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7] transition-colors"
            >
              <Plus className="w-4 h-4" /> 添加大床房
            </button>
            <button
              disabled={creatingRoom} onClick={() => void createRoom('标间')}
              className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg border border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7] transition-colors"
            >
              <Plus className="w-4 h-4" /> 添加标间
            </button>
            {fusion && FUSION_ROOM_TYPES.filter(t => t === '套房' || t === '亲子房').map(type => <button key={type} disabled={creatingRoom} onClick={() => void createRoom(type)}
              className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg border border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7]">
              <Plus className="w-4 h-4" /> 添加{type}
            </button>)}
            <button
              onClick={handleExport}
              disabled={rooms.length === 0}
              className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg bg-[#d4728a] text-white hover:bg-[#c25f79] transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <Download className="w-4 h-4" /> 导出住宿表
            </button>
          </div>
        </div>

        {choosingBeds && <FusionDialog label="选择亲子房床型" onClose={() => setChoosingBeds(false)}>
          <section className="grid gap-3">
            <h2>选择亲子房床型</h2>
            <button onClick={() => void createRoom('亲子房', 'mixed')}>{bedLabel('mixed')}</button>
            <button onClick={() => void createRoom('亲子房', 'double')}>{bedLabel('double')}</button>
            <button onClick={() => setChoosingBeds(false)}>取消</button>
          </section>
        </FusionDialog>}
        {roomMessage && <p role="status" className="mb-3 text-sm">{roomMessage}</p>}
        {/* 筛选栏 */}
        <div className="planner-stay-filters bg-white rounded-xl border border-gray-100 p-3 mb-4 flex flex-col gap-2.5">
          {/* 日期 */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-gray-400 w-8 shrink-0">日期</span>
            <Seg active={dateFilter === ALL} onClick={() => setDateFilter(ALL)}>全部</Seg>
            {stayDates.map((d) => (
              <span key={d} className="flex items-center">
                <Seg active={dateFilter === d} onClick={() => setDateFilter(d)}>{formatNight(d)}</Seg>
                <button
                  onClick={() => { if (confirm(`删除 ${formatNight(d)} 这一晚？该晚的入住记录会被清除。${d === twinGiftDate ? '赠送晚次改为待定。' : ''}`)) { removeStayDate(d); if (dateFilter === d) setDateFilter(ALL) } }}
                  className="ml-0.5 text-gray-300 hover:text-red-400"
                  title="删除该日期"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
            <span className="relative">
              <button
                onClick={() => setAddingDate((v) => !v)}
                className="flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg border border-dashed border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7]"
              >
                <CalendarPlus className="w-3.5 h-3.5" /> 添加日期
              </button>
              {addingDate && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setAddingDate(false)} />
                  <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-40 flex justify-center sm:absolute sm:inset-auto sm:top-full sm:left-0 sm:translate-y-0 [&>div]:static">
                    <DatePicker
                      onSelect={(iso) => addStayDate(iso)}
                      onClose={() => setAddingDate(false)}
                    />
                  </div>
                </>
              )}
            </span>
          </div>
          {/* 房型 */}
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs text-gray-400 w-8 shrink-0">房型</span>
            <Seg active={typeFilter === ALL} onClick={() => setTypeFilter(ALL)}>全部</Seg>
            <Seg active={typeFilter === '大床房'} onClick={() => setTypeFilter('大床房')}>大床房</Seg>
            <Seg active={typeFilter === '标间'} onClick={() => setTypeFilter('标间')}>标间</Seg>
            {fusion && <Seg active={typeFilter === '套房'} onClick={() => setTypeFilter('套房')}>套房</Seg>}
            {fusion && <Seg active={typeFilter === '亲子房'} onClick={() => setTypeFilter('亲子房')}>亲子房</Seg>}
          </div>
        </div>

        {/* 统计卡片 */}
        {nightStats ? (
          <div className="planner-room-totals flex gap-4 mb-6 flex-wrap">
            <StatCard value={nightStats.king} label="大床房·当晚" color="#d4728a" />
            <StatCard value={nightStats.twin} label="标间·当晚" color="#7c9ec9" />
            {fusion && <StatCard value={nightStats.suite} label="套房·当晚" color="#b07cc6" />}
            {fusion && <StatCard value={nightStats.family} label="亲子房·当晚" color="#408279" />}
            <StatCard value={nightStats.total} label="当晚房间数" color="#5fae8f" />
            <StatCard value={nightStats.people} label={fusion ? "当晚安排人数" : "当晚总人数"} color="#d99a4e" />
            <StatCard value={nightStats.checkIn} label={fusion ? "该晚开始安排人数" : "该晚开始住宿人数"} color="#b07cc6" />
          </div>
        ) : (
          <div className="planner-room-totals flex gap-4 mb-6 flex-wrap">
            <StatCard value={stats.king} label="大床房" color="#d4728a" />
            <StatCard value={stats.twin} label="标间" color="#7c9ec9" />
            {fusion && <StatCard value={stats.suite} label="套房" color="#b07cc6" />}
            {fusion && <StatCard value={stats.family} label="亲子房" color="#408279" />}
            <StatCard value={stats.total} label={fusion ? "全部房间安排" : "合计房间"} color="#5fae8f" />
            <StatCard value={stats.stayed} label="已安排住宿" color="#d99a4e" />

          </div>
        )}

        {fusion && setTwinGift && <section aria-label="酒店间夜" className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-100 bg-white p-3 text-sm">
          {billing.nights.length > 0 && <HotelRooms {...reports} nights={billing.nights} selected={dateFilter} />}
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>实订 <strong>{billing.actual}</strong> 间夜</span>
            <span>赠送标间 <strong>{billing.gifted}</strong> 间夜</span>
            <span>计费 <strong>{billing.billed}</strong> 间夜</span>
            {nightStats && twinGiftDate === dateFilter && <span>所选晚次计费 <strong>{nightStats.total - billing.gifted}</strong> 间夜</span>}
          </div>
          <label className="flex items-center gap-2 text-xs">赠送晚次
            <select aria-label="赠送晚次" value={twinGiftDate === undefined ? 'off' : twinGiftDate ?? 'pending'} onChange={event => {
              const value = event.target.value
              void setTwinGift(value !== 'off', value === 'off' || value === 'pending' ? null : value)
            }}>
              <option value="off">无赠送</option>
              <option value="pending">日期待定</option>
              {stayDates.map(date => <option value={date} key={date}>{date}</option>)}
            </select>
          </label>
        </section>}

        <div className="planner-stay-stats flex gap-4 mb-4 flex-wrap" aria-label="住宿待办">
          <StatCard value={todos.needsRoom.length} label="需要住宿·待分房" color="#9ca3af" names={todos.needsRoom.map(g => g.name)} />
          <StatCard value={todos.needsDecision.length} label="住宿需求待确认" color="#9ca3af" names={todos.needsDecision.map(g => g.name)} />
          <StatCard value={todos.needsDates.length} label="已分房·晚次待定" color="#d99a4e" names={todos.needsDates.map(g => g.name)} />
        </div>

        {fusion && <div className="planner-room-sort flex items-center gap-2 mb-3 text-sm">
          <input type="search" aria-label="查找房间" placeholder="搜房号、入住人或户名" value={roomSearch}
            onChange={event => setRoomSearch(event.target.value)} className="min-w-0 flex-1 rounded border px-2 py-1.5" />
          <label htmlFor="planner-room-sort">房间排序</label>
          <select id="planner-room-sort" value={roomSort} onChange={e => changeRoomSort(e.target.value)}><option value="type">房型分组</option><option value="number">房号</option><option value="original">原始顺序</option></select>
          <span className="text-xs text-gray-500">{roomSort === 'original' ? '保留导入或添加顺序' : '房号按数字自然升序'} · 仅本机</span>
        </div>}
        {fusion && duplicateLabels.length > 0 && <p role="alert">已有重名房间：{duplicateLabels.join('、')}。请核对后修改房号，系统不会自动改名。</p>}
        {/* 房间卡片 */}
        {visibleRooms.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-100 py-16 text-center">
            <BedDouble className="w-10 h-10 text-gray-200 mx-auto mb-3" />
            <p className="text-gray-400 text-sm">
              {rooms.length === 0 ? (fusion ? <><span className="md:hidden">还没有房间，点击「添加房间」开始安排住宿</span><span className="hidden md:inline">还没有房间，点击右上角「添加大床房 / 添加标间」开始安排住宿</span></> : '还没有房间，点击右上角「添加大床房 / 添加标间」开始安排住宿') : roomNeedle ? '没有匹配的房间或入住人' : '当前筛选条件下没有房间'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {visibleRooms.map((room) => {
              const occupants = occupantsOf(room)
              const capacity = roomCapacity(room)
              const roomColors = {
                大床房: ['from-[#fbeef2]', 'bg-[#d4728a]', 'text-[#d4728a]'],
                标间: ['from-[#e9f0fa]', 'bg-[#7c9ec9]', 'text-[#426791]'],
                亲子房: ['from-[#e3f4ef]', 'bg-[#408279]', 'text-[#326a62]'],
                套房: ['from-[#f3edf8]', 'bg-[#77518b]', 'text-[#77518b]'],
              }[room.type]
              const occupancy = roomOccupancy(room, guests, stayDates)
              const overNights = occupancy.over.filter(n => dateFilter === ALL || n.date === dateFilter)
              const over = overNights.length > 0
              const emptyThisNight = dateFilter !== ALL && occupants.length === 0
              return (
                <div key={room.id} className={`bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden flex flex-col transition-opacity ${emptyThisNight ? 'opacity-60' : ''}`}>
                  {/* 卡片头：图标徽章 + 房号 */}
                  <div className={`flex items-center gap-3 px-4 py-3 bg-gradient-to-r to-white ${roomColors[0]}`}>
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 text-white shadow-sm ${roomColors[1]}`}>
                      {room.type === '大床房' ? <BedDouble className="w-5 h-5" /> : <Bed className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        {fusion ? <FusionFieldEditor key={room.id} kind="room" entityId={room.id} label="房号" value={room.label} /> : editingRoomId === room.id ? (
                          <input
                            value={labelDraft}
                            autoFocus
                            onChange={(e) => setLabelDraft(e.target.value)}
                            onBlur={commitLabel}
                            onKeyDown={(e) => e.key === 'Enter' && commitLabel()}
                            className="w-28 px-2 py-0.5 border border-[#f0c4d0] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-rose-200"
                          />
                        ) : (
                          <button onClick={() => startEditLabel(room)} className="flex items-center gap-1 group min-w-0" title="点击修改房号">
                            <span className="font-semibold text-gray-800 truncate">{room.label}</span>
                            <Pencil className="w-3 h-3 text-gray-300 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                          </button>
                        )}
                      </div>
                      {fusion && duplicateLabels.includes(room.label) && <p className="text-xs">标识：{room.id}</p>}
                      {fusion ? <select aria-label={`${room.label}的房型`} className={`max-w-full bg-transparent text-xs ${roomColors[2]}`}
                        value={room.type} onChange={async event => {
                          const type = event.target.value as Room['type']
                          if (room.reservedGuestIds?.length && type !== '套房' && !confirm(`将「${room.label}」改为${type}会解除套房预留入住人限制。确认更改？`)) return
                          if (await updateRoom(room.id, { type }) !== false && typeFilter !== ALL) setTypeFilter(type)
                        }}>
                        {FUSION_ROOM_TYPES.map(type => <option key={type}>{type}</option>)}
                      </select> : <span className={`text-xs ${roomColors[2]}`}>{room.type}</span>}

                    </div>
                    <button
                      onClick={() => { if (confirm(`删除 ${room.label}？入住宾客将被移出房间。`)) removeRoom(room.id) }}
                      className="p-1.5 text-gray-300 hover:text-red-400 hover:bg-white/60 rounded-lg transition-colors shrink-0"
                      title="删除房间"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-4 flex-1 flex flex-col">

                  {fusion && room.type === '亲子房' && <label className="mb-3 text-xs text-[#326a62]">亲子房床型
                    <select aria-label={room.label + '的床型'} className="block w-full text-xs border"
                      value={room.familyBeds ?? 'mixed'} onChange={event => {
                        const familyBeds = event.target.value as FamilyBeds
                        if (familyBeds === 'mixed' && occupancy.peak > 3 && !confirm('该房间已有晚次超过 3 人，仍要改为 3 人床型吗？')) return
                        void updateRoom(room.id, { familyBeds })
                      }}>
                      <option value="mixed">{bedLabel('mixed')}</option>
                      <option value="double">{bedLabel('double')}</option>
                    </select>
                  </label>}
                  {/* 入住人 */}
                  <div className="flex-1">
                    {occupants.length === 0 ? (
                      <div className="text-sm text-gray-300 py-4 text-center border border-dashed border-gray-100 rounded-lg">
                        {emptyThisNight ? '该晚空置' : '暂无入住人'}
                      </div>
                    ) : (
                      <ul className="space-y-2 mb-1">
                        {occupants.map((g) => (
                          <li key={g.id} className="px-2.5 py-2 bg-[#faf9f7] rounded-lg">
                            <div className="flex items-center justify-between">
                              <span className="min-w-0 [overflow-wrap:anywhere] text-sm text-gray-700">{g.name}</span>
                              <button
                                onClick={() => {
                                  if (!confirm(`将“${g.name}”移出「${room.label}」并清除这间房的晚次？`)) return
                                  if (clearGuestRoom) void clearGuestRoom(g.id, room.id)
                                  else void assignGuestToRoom(g.id, null)
                                }}
                                className="text-gray-300 hover:text-red-400 transition-colors shrink-0"
                                title="移出房间"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            {/* 每位宾客独立选择晚次 */}
                            {fusion && <div className="mt-1.5"><FusionGuestDates guest={g} dates={stayDates} roomId={room.id} /></div>}
                            {!fusion && <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                              {stayDates.length === 0 ? (
                                <span className="text-[11px] text-gray-300">先在上方「＋添加日期」，再点选住哪几晚</span>
                              ) : (
                                stayDates.map((d) => {
                                  const on = (g.stayDates || []).includes(d)
                                  return (
                                    <button
                                      key={d}
                                      aria-label={`${g.name}住宿${d}`}
                                      aria-pressed={on}
                                      onClick={() => toggleNight(g, d)}
                                      className={`text-[11px] px-1.5 py-0.5 rounded transition-colors ${
                                        on ? 'bg-[#d4728a] text-white' : 'bg-white text-gray-400 border border-gray-200 hover:border-[#f0c4d0]'
                                      }`}
                                    >
                                      {formatNight(d)}
                                    </button>
                                  )
                                })
                              )}
                            </div>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* 容量 + 添加 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-gray-50">
                    <span className={`text-xs ${over ? 'text-red-400' : 'text-gray-400'}`}>
                      {`每晚建议 ${capacity} 人 · ${dateFilter === ALL ? `共安排 ${occupants.length} 人，单晚最多 ${occupancy.peak} 人` : `当晚 ${occupants.length} 人`}`}
                      {over && `（超员：${overNights.map(n => `${formatNight(n.date)} ${n.people}人`).join('、')}）`}
                      {occupancy.undated.length > 0 && `；${occupancy.undated.length} 人晚次待定，尚未计入每晚人数`}
                    </span>
                    <button
                      onClick={() => setPickerRoomId(room.id)}
                      className="flex shrink-0 items-center gap-1 text-xs px-2.5 py-1.5 rounded-lg border border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7] transition-colors"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> 添加宾客
                    </button>
                  </div>
                  {fusion && <div className="planner-room-notes mt-3 pt-3 border-t border-gray-100"><p className="text-xs text-gray-500 mb-1.5">房间备注</p><FusionFieldEditor kind="roomNotes" entityId={room.id} label="房间备注" value={room.notes ?? ''} /></div>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* 宾客选择弹窗 */}
      {!fusion && pickerRoomId && rooms.some(r => r.id === pickerRoomId) && (
        <GuestPicker
          targetRoom={rooms.find((r) => r.id === pickerRoomId)!}
          guests={guests}
          onAssign={(guestId) => assignGuestToRoom(guestId, pickerRoomId)}
          onClose={() => setPickerRoomId(null)}
        />
      )}
      {fusion && pickerRoomId && rooms.find(room => room.id === pickerRoomId) && <FusionRoomArrangement key={pickerRoomId}
        room={rooms.find(room => room.id === pickerRoomId)!} guests={guests} dates={stayDates} initialDate={dateFilter === ALL ? undefined : dateFilter}
        onClose={message => { setPickerRoomId(null); setRoomMessage(message ?? '') }} />}
    </div>
  )
}

function Seg({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`text-xs px-3 py-1.5 rounded-lg font-medium transition-colors ${
        active ? 'bg-[#d4728a] text-white' : 'bg-gray-50 text-gray-500 hover:bg-gray-100'
      }`}
    >
      {children}
    </button>
  )
}

function StatCard({ value, label, color, names }: { value: number; label: string; color: string; names?: string[] }) {
  const [open, setOpen] = useState(false)
  const fusion = useFusionMode()
  const palette: Record<string, string> = { '#d4728a': '#a44861', '#7c9ec9': '#426791', '#5fae8f': '#36734f', '#d99a4e': '#8b5e16', '#b07cc6': '#77518b', '#9ca3af': '#746870' }
  const interactive = !!names?.length
  const card = 'planner-stat bg-white rounded-xl p-4 flex-1 min-w-[110px] border border-gray-100 text-left'
  const content = <>
    <span className="block text-2xl font-bold" style={{ color: fusion ? palette[color] ?? color : color }}>{value}</span>
    <span className="block text-sm text-gray-500">{label}{interactive && <span className="ml-1" aria-hidden>ⓘ</span>}</span>
  </>
  if (!interactive) return <div className={card}>{content}</div>
  return <>
    <button type="button" className={card} aria-haspopup="dialog" aria-label={`查看${label}（${value} 人）`} onClick={() => setOpen(true)}>{content}</button>
    {open && <FusionDialog label={label} onClose={() => setOpen(false)}>
      <section className="p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <h2>{label}（{value} 人）</h2>
          <button onClick={() => setOpen(false)}>关闭</button>
        </div>
        <ul className="space-y-1">{names.map((name, i) => <li key={i}>{name}</li>)}</ul>
      </section>
    </FusionDialog>}
  </>
}

function GuestPicker({
  targetRoom,
  guests,
  onAssign,
  onClose,
}: {
  targetRoom: Room
  guests: Guest[]
  onAssign: (guestId: string) => void | Promise<boolean>
  onClose: () => void
}) {
  const [q, setQ] = useState('')
  const roomState = (roomId: string | null) => (roomId ? (targetRoom.id === roomId ? '本房间' : '其他房间') : '未安排')

  const occupantCount = guests.filter((g) => g.roomId === targetRoom.id).length

  const [assigning, setAssigning] = useState(false)
  const handleAssign = async (guestId: string) => {
    setAssigning(true)
    try { await onAssign(guestId) } finally { setAssigning(false) }
  }

  const filtered = guests.filter(
    (g) => (g.stayNeed === undefined || g.stayNeed === 'needed') && (g.name.includes(q) || g.group.includes(q) || (g.phone || '').includes(q))
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl w-full max-w-lg max-h-[80vh] flex flex-col shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-2 px-5 py-4 border-b border-gray-100">
          <div className="min-w-0 flex flex-wrap items-center gap-2 [overflow-wrap:anywhere]">
            <DoorOpen className="w-4 h-4 text-[#d4728a]" />
            <span className="font-semibold text-gray-800">添加到「{targetRoom.label}」</span>
            <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-500">
              已安排 {occupantCount} 人，按晚核对容量
            </span>
          </div>
          <button aria-label="关闭宾客选择" onClick={onClose} className="shrink-0 p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-50">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3">
          <div className="flex items-center gap-2 px-3 py-2 border border-gray-200 rounded-lg focus-within:ring-2 focus-within:ring-rose-200">
            <Search className="w-4 h-4 text-gray-300" />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="搜索姓名 / 分组 / 电话"
              className="min-w-0 flex-1 text-sm outline-none"
              autoFocus
            />
          </div>
          <p className="text-xs text-gray-400 mt-2">分配后请在房间卡片上点日期，手动选择 TA 住哪几晚。</p>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-2">
          {filtered.length === 0 ? (
            <p className="text-center text-sm text-gray-300 py-10">没有匹配的宾客，可先在「宾客名单」添加</p>
          ) : (
            <ul>
              {filtered.map((g) => {
                const inThisRoom = g.roomId === targetRoom.id
                const state = roomState(g.roomId)
                return (
                  <li key={g.id} className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg hover:bg-[#fdf5f7]">
                    <div className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="text-sm text-gray-800">{g.name}</span>
                      <span className="text-xs text-gray-400 ml-2">{g.group}</span>
                      {g.status === 'confirmed' && <span className="text-[11px] text-emerald-500 ml-2">已确认</span>}
                    </div>
                    {inThisRoom ? (
                      <span className="text-xs text-emerald-500 px-2 py-1 shrink-0">已安排住宿</span>
                    ) : (
                      <button
                        disabled={assigning}
                        onClick={() => void handleAssign(g.id)}
                        className="text-xs px-3 py-1.5 rounded-lg border border-[#f0c4d0] text-[#d4728a] hover:bg-[#fdf5f7] transition-colors shrink-0"
                      >
                        {state === '未安排' ? '安排住宿' : `移入（原${state}）`}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}
