import type { Core } from './core.ts'
import { guestViews } from './households.ts'
import { accommodationBilling } from '../utils/accommodation.ts'

export const defaultCategories = ['宴席', '住宿', '酒水饮料', '婚庆布置', '摄影', '摄像', '化妆', '婚纱礼服', '司仪主持', '婚车交通', '喜糖', '伴手礼', '婚礼用品', '珠宝首饰', '红包礼金支出', '其他']
export const quantityLabels = {
  manual: '手动填写', tables: '宴席桌数', confirmed: '已确认人数', expected: '预计出席人数', households: '出席户数',
  twin: '标间计费间夜', king: '大床房间夜', suite: '套房间夜', family: '亲子房全部间夜', familyThree: '亲子房 3 人间（1.35m + 1.8m）', familyFour: '亲子房 4 人间（两张 1.5m）',
}
export type QuantitySource = keyof typeof quantityLabels
export type Category = { id: string; name: string }
export type Payment = { id: string; date: string; amount: number; refund: boolean; payer: string; note: string }
export type ExpenseFields = {
  id: string; name: string; categoryId: string; vendor: string; notes: string; due: string
  price: number | null; quantity: number | null; unit: string; source: QuantitySource
}
export type Expense = ExpenseFields & { revision: number; payments: Payment[] }
export type Budget = { revision: number; categories: Category[]; items: Expense[] }
export function initialBudget(): Budget {
  return { revision: 0, categories: defaultCategories.map((name, i) => ({ id: 'default-' + i, name })), items: [] }
}

export function linkedQuantities(core: Core) {
  const guests = guestViews(core)
  const confirmed = guests.filter(g => g.attendance === 'confirmed')
  const billing = accommodationBilling(Object.values(core.rooms), guests, core.config.stayDates, core.config.twinGiftDate)
  const nights = (type: 'king' | 'suite' | 'family' | 'familyFour') => billing.nights.reduce((sum, n) => sum + n[type], 0)
  return {
    tables: core.tableOrder.length, confirmed: confirmed.length, expected: guests.filter(g => g.attendance !== 'declined').length,
    households: new Set(confirmed.map(g => g.household ? 'h:' + g.household.id : 'g:' + g.id)).size,
    twin: billing.twin - billing.gifted, king: nights('king'), suite: nights('suite'), family: nights('family'),
    familyThree: nights('family') - nights('familyFour'), familyFour: nights('familyFour'),
  }
}

// Currency is stored as integer fen. A missing quote is distinct from a free item.
export function parsePrice(value: string) {
  const s = value.trim()
  if (!s) return null
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN
  const [yuan, fraction = ''] = s.split('.')
  return Number(yuan) * 100 + Number(fraction.padEnd(2, '0'))
}
export const money = (fen: number) => '¥' + (fen / 100).toLocaleString('zh-CN', { maximumFractionDigits: 2 })
export const signed = (p: Payment) => p.refund ? -p.amount : p.amount
export function balance(item: Expense) {
  const total = item.price === null ? null : item.price * (item.quantity ?? 1)
  const paid = item.payments.reduce((n, p) => n + signed(p), 0)
  return { total, paid, unpaid: total === null ? 0 : Math.max(total - paid, 0), refund: total === null ? 0 : Math.max(paid - total, 0) }
}
export function summary(items: Expense[]) {
  const stats = { total: 0, paid: 0, unpaid: 0, refund: 0, pending: 0 }
  for (const item of items) {
    const b = balance(item)
    stats.total += b.total ?? 0
    stats.paid += b.paid
    stats.unpaid += b.unpaid
    stats.refund += b.refund
    if (b.total === null) stats.pending++
  }
  return stats
}
export function payerTotals(items: Expense[]) {
  const totals = new Map<string, number>()
  for (const p of items.flatMap(item => item.payments)) {
    const name = p.payer || '未指定'
    totals.set(name, (totals.get(name) ?? 0) + signed(p))
  }
  return [...totals]
}
export function todayCN() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
}
export function dueReminder(item: Expense, today: string) {
  const { unpaid, total } = balance(item)
  if (!item.due || (!unpaid && total !== null)) return ''
  const days = (Date.parse(item.due) - Date.parse(today)) / 86400000
  return days < 0 ? `已逾期 ${-days} 天` : days === 0 ? '今天到期' : days <= 7 ? `${days} 天后到期` : ''
}
