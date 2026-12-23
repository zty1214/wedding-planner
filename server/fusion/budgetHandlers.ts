import { balance, initialBudget, quantityLabels, summary } from '../../src/fusion/budget.ts'
import type { Budget, Category, ExpenseFields, Payment } from '../../src/fusion/budget.ts'
import type { Core } from '../../src/fusion/core.ts'
import { CommandError } from '../../src/fusion/protocol.ts'
import type { Command } from '../../src/fusion/protocol.ts'

function check(condition: unknown, conflict = false): asserts condition {
  if (!condition) throw new CommandError(conflict ? 'CONFLICT' : 'INVALID_INPUT')
}
function shape(value: unknown, fields: string) {
  const keys = fields.split(' ')
  check(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k)))
}
function text(s: string, max = 100) {
  return typeof s === 'string' && s === s.trim() && s.length <= max
}
function date(s: string) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s
}
function integer(n: number) { return Number.isSafeInteger(n) && n >= 0 }
function unique(rows: { id: string }[]) {
  check(Array.isArray(rows) && rows.every(r => r && typeof r.id === 'string' && /^[a-z0-9_-]{1,64}$/i.test(r.id)))
  check(new Set(rows.map(r => r.id)).size === rows.length)
}
const fields = 'id name categoryId vendor notes due price quantity unit source'
export function validateBudget(b: Budget) {
  shape(b, 'revision categories items')
  check(integer(b.revision))
  unique(b.categories)
  unique(b.items)
  check(new Set(b.categories.map(c => c.name)).size === b.categories.length)
  for (const c of b.categories) {
    shape(c, 'id name')
    check(text(c.name, 40) && c.name)
  }
  const categories = new Set(b.categories.map(c => c.id))
  for (const item of b.items) {
    shape(item, fields + ' revision payments')
    check(integer(item.revision) && categories.has(item.categoryId) && text(item.name) && item.name)
    check(text(item.vendor) && text(item.notes, 500) && text(item.unit, 12) && (item.due === '' || date(item.due)))
    check(typeof item.source === 'string' && Object.hasOwn(quantityLabels, item.source))
    check(item.quantity === null ? item.source === 'manual' : integer(item.quantity))
    check(item.price === null || integer(item.price))
    unique(item.payments)
    for (const p of item.payments) {
      shape(p, 'id date amount refund payer note')
      check(date(p.date) && integer(p.amount) && p.amount > 0 && typeof p.refund === 'boolean' && text(p.payer) && text(p.note, 500))
    }
    const result = balance(item)
    check(result.total === null || integer(result.total))
    check(integer(result.paid) && integer(item.payments.reduce((n, p) => n + p.amount, 0)))
  }
  check(Object.values(summary(b.items)).every(integer))
}

// Category order and individual expenses have independent optimistic revisions.
export function applyBudget(core: Core, p: Record<string, unknown>, cmd: Command) {
  const b = core.budget ??= initialBudget()
  if (cmd.type === 'budget.categories') {
    shape(p, 'categories')
    check(cmd.expectedRevisions.categories === b.revision, true)
    const categories = p.categories as Category[]
    unique(categories)
    check(b.items.every(item => categories.some(c => c.id === item.categoryId)), true)
    b.categories = categories
    b.revision++
    return
  }
  check(typeof p.id === 'string')
  const item = b.items.find(row => row.id === p.id)
  const key = 'expense:' + p.id
  if (cmd.type === 'budget.add') {
    shape(p, fields)
    check(!item && !core.retiredIds?.includes(key), true)
    b.items.push({ ...p as ExpenseFields, revision: 0, payments: [] })
    return
  }
  check(item && cmd.expectedRevisions[key] === item.revision, true)
  switch (cmd.type) {
    case 'budget.update':
      shape(p, fields)
      Object.assign(item, p)
      break
    case 'budget.delete':
      shape(p, 'id')
      check(!item.payments.length)
      b.items = b.items.filter(i => i.id !== p.id)
      core.retiredIds = [...(core.retiredIds ?? []), key]
      return
    case 'budget.payment':
      shape(p, 'id payment')
      item.payments.push(p.payment as Payment)
      break
    case 'budget.removePayment':
      shape(p, 'id paymentId')
      check(item.payments.some(row => row.id === p.paymentId), true)
      item.payments = item.payments.filter(row => row.id !== p.paymentId)
      break
    default: throw new CommandError('INVALID_INPUT')
  }
  item.revision++
}
