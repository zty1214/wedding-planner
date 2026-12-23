import { initialBudget, money, quantityLabels } from './budget.ts'
import { stayInRoom } from './guestStays.ts'
import { bedLabel, TRAVEL_LABELS } from '../types/index.ts'
import type { Pending } from './outbox.ts'
import type { ProjectSnapshot } from './repository.ts'

export function describePayload(item: Pending, snapshot: ProjectSnapshot | null): string {
  const labels: Record<string, string> = { familyBeds: '亲子房床型', vendor: '供应商', price: '金额或单价', quantity: '数量', unit: '单位', source: '数量来源', due: '下次付款日期',
    categoryId: '费用分类', payment: '流水', payments: '付款流水', refund: '类型', amount: '金额', payer: '付款人', note: '备注', categories: '分类', name: '姓名', group: '分组', phone: '电话', notes: '备注', title: '标题', content: '正文', category: '分类',
    stayDates: '住宿晚次', customGroups: '自定义分组', createdAt: '创建时间', updatedAt: '更新时间', tableId: '桌位', roomId: '房间', seatIndex: '座号', dates: '住宿晚次', date: '晚次', additionalRoomStays: '其他房间晚次', household: '户', travelMode: '出行方式', reservedGuestIds: '指定入住人', twinGiftDate: '赠送标间晚次', byNight: '分晚安排', moveConflictingNights: '移入所选晚次', stayNeed: '住宿需求', attendance: '出席状态', side: '归属',
    guestIds: '宾客', seating: '排座', newRoom: '新房间', label: '名称', seats: '座位数', x: '横向位置', y: '纵向位置', rotation: '旋转角度', mainStagePos: '舞台位置', type: '房型', guestId: '宾客', firstId: '第一位宾客', secondId: '第二位宾客' }
  const enums: Record<string, string> = { pending: '待确认', needed: '需要', not_needed: '不需要', confirmed: '已确认', declined: '不出席', unset: '未设置', bride: '女方', groom: '男方', shared: '共同' }
  function value(key: string, v: unknown): string {
    if (item.command.type.startsWith('budget.')) {
      if (key === 'price' && v === null) return '待报价'
      if (key === 'quantity' && v === null) return '直接填总价'
      if ((key === 'amount' || key === 'price') && typeof v === 'number') return money(v)
      if (key === 'refund') return v ? '退款' : '付款'
      if (key === 'source') return quantityLabels[v as keyof typeof quantityLabels] ?? '未知'
      if (key === 'categoryId') return (snapshot?.data.budget ?? initialBudget()).categories.find(c => c.id === v)?.name ?? '原分类不可见'
    }
    if (key === 'familyBeds' && (v === 'mixed' || v === 'double')) return bedLabel(v)
    if (v === null) return '清除'
    if (key === 'guestIds' && Array.isArray(v)) {
      if (item.command.type === 'household.create') return `${v.length} 人`
      return v.map(id => value('guestId', id)).join('、')
    }
    if (key === 'seating' && v && typeof v === 'object' && 'tableId' in v && 'seats' in v && Array.isArray(v.seats)) {
      return `${value('tableId', v.tableId)} · 第 ${v.seats.map(i => value('seatIndex', i)).join('、')} 座`
    }
    if (key === 'seatIndex' && typeof v === 'number') return String(v + 1)
    if (typeof v === 'string') {
      if (key === 'tableId') return snapshot?.data.tables[v]?.label ?? '原桌位当前不可见'
      if (key === 'roomId') return snapshot?.data.rooms[v]?.label ?? '原房间当前不可见'
      if (key === 'guestId' || key === 'firstId' || key === 'secondId') return snapshot?.data.guests[v]?.name ?? '原宾客当前不可见'
      return key === 'travelMode' ? TRAVEL_LABELS[v as keyof typeof TRAVEL_LABELS] ?? v : ['stayNeed', 'attendance', 'side'].includes(key) ? enums[v] ?? v : v || '（空）'
    }
    if (Array.isArray(v)) return v.map(entry => value(key, entry)).join('、') || '清空'
    if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${labels[k] ?? k}：${value(k, x)}`).join('；')
    return String(v)
  }
  if (snapshot?.dataEpoch !== item.command.dataEpoch) snapshot = null
  const payload = item.command.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '请导出草稿查看完整内容。'
  const id = typeof payload.id === 'string' ? payload.id : ''
  const kind = item.command.type.split('.')[0]
  if (item.command.type === 'guest.delete' && payload.scope === 'household') return '删除整户 · ' + Object.keys(item.command.expectedRevisions).length + ' 人'
  const target = kind === 'budget' ? snapshot?.data.budget?.items.find(i => i.id === id)?.name : kind === 'guest' ? snapshot?.data.guests[id]?.name : kind === 'table' ? snapshot?.data.tables[id]?.label : kind === 'room' ? snapshot?.data.rooms[id]?.label : kind === 'note' ? snapshot?.notes?.find(n => n.id === id)?.title : undefined
  const entries = Object.entries(payload).filter(([k]) => k !== 'id').flatMap(([k, v]) => k === 'patch' && v && typeof v === 'object' && !Array.isArray(v) ? Object.entries(v) : [[k, v]])
  return [target ? `对应记录：${target}` : id && !item.command.type.endsWith('.add') ? '对应记录请结合当前安排或导出的草稿核对。' : '',
    ...entries.map(([k, v]) => `${labels[String(k)] ?? k}：${value(String(k), v)}`)].filter(Boolean).join('\n')
}
/** Compare against an explicitly fetched confirmed snapshot, never an optimistic view. */
export function describeCurrent(item: Pending, current: ProjectSnapshot): string {
  if (item.command.dataEpoch !== current.dataEpoch) return '项目已恢复到其他数据代次。原草稿不能直接覆盖当前安排，请逐项重新核对。'
  const payload = item.command.payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '请在对应页面核对当前安排。'
  const kind = item.command.type.split('.')[0], id = typeof payload.id === 'string' ? payload.id : ''
  const describe = (entity: object, type = item.command.type) => {
    const { revision, ...fields } = entity as Record<string, import('./protocol.ts').Json>
    return `记录版本：${revision}\n` + describePayload({ ...item, command: { ...item.command, type, payload: fields } }, current)
  }
  if (kind === 'budget') {
    const budget = current.data.budget ?? initialBudget()
    if (item.command.type === 'budget.categories') return budget.categories.map(c => c.name).join('、')
    const expense = budget.items.find(i => i.id === id)
    return expense ? describe(expense) : '云端暂无此费用。'
  }
  if (item.command.type === 'guest.delete' && payload.scope === 'household') return Object.values(current.data.guests).filter(g => g.household?.id === id).map(g => g.name).join('、') || '当前已无此户'
  if (item.command.type === 'guest.swapSeats') return [payload.firstId, payload.secondId].map(key => typeof key === 'string' && Object.hasOwn(current.data.guests, key) ? describe(current.data.guests[key]) : '原宾客当前不存在').join('\n\n')
  if (['project', 'group', 'stayDate', 'stayGift'].includes(kind)) return describe(current.data.config)
  const entities = kind === 'guest' ? current.data.guests : kind === 'table' ? current.data.tables : kind === 'room' ? current.data.rooms : null
  const entity = entities && Object.hasOwn(entities, id) ? entities[id] : kind === 'note' ? current.notes?.find(note => note.id === id) : undefined
  if (!entity) return ['guest', 'table', 'room', 'note'].includes(kind) ? kind === 'note' && !current.notes ? '当前笔记内容未完整读取，请重试。' : item.command.type.endsWith('.add') ? '当前没有此记录；需结合前序草稿判断新增依赖。' : '此记录当前不存在，不能直接按原记录继续编辑。' : '此操作涉及历史或回收内容，请在历史页面核对预览。'
  const sections = [describe(entity)]
  if (['table.deleteWithGuests', 'table.insertSeat', 'table.resize'].includes(item.command.type) || item.command.type === 'room.deleteWithAssignments') {
    const guests = current.data.guestOrder.map(key => current.data.guests[key]).filter(g => kind === 'table' ? g.tableId === id : stayInRoom(g, id))
    sections.push(`当前关联宾客（${guests.length} 人）：`, ...guests.map(guest => describe(guest, 'guest.update')))
  }
  return sections.join('\n\n')
}
