import * as XLSX from 'xlsx'
import type { Budget } from './budget.ts'
import { balance, payerTotals, quantityLabels, summary } from './budget.ts'

export function budgetWorkbook(budget: Budget) {
  const book = XLSX.utils.book_new()
  function sheet(name: string, rows: (string | number)[][]) {
    const data = XLSX.utils.aoa_to_sheet(rows)
    data['!cols'] = rows[0].map(label => ({ wch: ['备注', '供应商', '费用项目'].includes(String(label)) ? 32 : 18 }))
    XLSX.utils.book_append_sheet(book, data, name)
  }
  function totals(name: string, s: ReturnType<typeof summary>) {
    return [name, s.total / 100, s.paid / 100, s.unpaid / 100, s.refund / 100, s.pending]
  }
  const groups = budget.categories.map(c => ({ ...c, items: budget.items.filter(i => i.categoryId === c.id) }))
  sheet('分类汇总', [['分类', '总金额', '已付款（净额）', '待付款', '待退款', '待报价项数'],
    ...groups.map(g => totals(g.name, summary(g.items))), totals('合计', summary(budget.items))])
  sheet('费用明细', [['分类', '费用项目', '总金额', '已付款', '待付款', '待退款', '单价', '数量', '单位', '数量来源', '下次付款日期', '供应商', '备注'],
    ...groups.flatMap(g => g.items.map(i => {
      const b = balance(i)
      return [g.name, i.name, b.total === null ? '待报价' : b.total / 100, b.paid / 100, b.total === null ? '' : b.unpaid / 100,
        b.refund / 100, i.quantity === null || i.price === null ? '' : i.price / 100, i.quantity ?? '', i.unit,
        i.quantity === null ? '' : quantityLabels[i.source], b.unpaid || b.total === null ? i.due : '', i.vendor, i.notes]
    }))])
  sheet('付款流水', [['分类', '费用项目', '日期', '类型', '金额', '付款人', '备注'],
    ...groups.flatMap(g => g.items.flatMap(i => i.payments.map(p => [g.name, i.name, p.date, p.refund ? '退款' : '付款', p.amount / 100, p.payer, p.note])))])
  sheet('付款人汇总', [['付款人', '净支出'], ...payerTotals(budget.items).map(([name, cents]) => [name, cents / 100])])
  return book
}
