import { Fragment, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Download, Pencil, Plus, Trash2 } from 'lucide-react'
import { usePendingInputGuard } from '../fusion/PendingInputGuard'
import { RepositoryContext } from '../fusion/RepositoryContext'
import { ExportContext } from '../fusion/ExportContext'
import FusionDialog from '../fusion/FusionDialog'
import { balance, dueReminder, initialBudget, linkedQuantities, money, parsePrice, payerTotals, quantityLabels, summary, todayCN } from '../fusion/budget'
import type { Budget, Category, Expense, ExpenseFields, QuantitySource } from '../fusion/budget'
import type { ProjectSnapshot } from '../fusion/repository'
import type { Json } from '../fusion/protocol'
import './budget.css'

type Save = (type: string, payload: Json, item?: Expense) => Promise<boolean>
type Counts = ReturnType<typeof linkedQuantities>
type Editor = { kind: 'add'; category: string } | { kind: 'edit' | 'payment'; item: Expense }
const unitFor = (s: QuantitySource) => s === 'tables' ? '桌' : s === 'households' ? '户' :
  s === 'confirmed' || s === 'expected' ? '人' : s === 'manual' ? '' : '间夜'

export default function BudgetPage() {
  const repo = useContext(RepositoryContext)!
  const { snapshot } = useSyncExternalStore(repo.subscribe, repo.getSnapshot)
  return snapshot && <Ledger key={snapshot.dataEpoch} snapshot={snapshot} />
}

function Ledger({ snapshot }: { snapshot: ProjectSnapshot }) {
  const repo = useContext(RepositoryContext)!
  const openExport = useContext(ExportContext)
  const budget = snapshot.data.budget ?? initialBudget()
  const counts = useMemo(() => linkedQuantities(snapshot.data), [snapshot.data])
  const [today, setToday] = useState(todayCN)
  useEffect(() => {
    const timer = setInterval(() => setToday(todayCN()), 60000)
    return () => clearInterval(timer)
  }, [])
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [editor, setEditor] = useState<Editor | null>(null)
  const [managing, setManaging] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const dirty = useRef(false)
  usePendingInputGuard(dirty)
  const totals = summary(budget.items)
  const payers = payerTotals(budget.items)
  const reminders = budget.items.filter(i => dueReminder(i, today)).sort((a, b) => a.due.localeCompare(b.due))
  function start(next: Editor | null) {
    if (writing.current) return
    if (editor && next && editor.kind === next.kind && (editor.kind === 'add'
      ? next.kind === 'add' && editor.category === next.category
      : next.kind !== 'add' && editor.item.id === next.item.id)) {
      document.querySelector<HTMLElement>('.budget-editor')?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (dirty.current && next && !confirm('放弃当前尚未保存的输入？')) return
    dirty.current = false
    setError('')
    setEditor(next)
    if (next) {
      const id = next.kind === 'add' ? next.category : next.item.categoryId
      setCollapsed(old => old.filter(c => c !== id))
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.budget-editor')?.scrollIntoView({ block: 'nearest' }))
    }
  }
  const save: Save = async (type, payload, item) => {
    if (writing.current) return false
    writing.current = true
    setBusy(true)
    setError('')
    try {
      const revisions = item ? { ['expense:' + item.id]: item.revision } : {}
      const ok = await repo.dispatchLocal(type, payload, revisions, snapshot.dataEpoch)
      if (!ok) setError('未能保存，请核对同步状态和当前记录。')
      return ok
    } finally { writing.current = false; setBusy(false) }
  }
  const current = editor && editor.kind !== 'add' ? budget.items.find(i => i.id === editor.item.id) : null
  const stale = editor && (editor.kind === 'add' ? !budget.categories.some(c => c.id === editor.category) : current?.revision !== editor.item.revision)
  return <div className="planner-page budget-page h-full overflow-y-auto">
    <div className="max-w-7xl mx-auto p-3 sm:p-6 space-y-4">
      <header className="flex flex-wrap gap-2 items-center">
        <h2 className="mr-auto">婚礼预算</h2>
        <button onClick={() => setManaging(true)} disabled={!!editor}>管理分类</button>
        <button onClick={() => openExport?.('budget')}><Download size={15} />导出预算</button>
        <button className="primary" disabled={busy || !budget.categories.length} onClick={() => start({ kind: 'add', category: budget.categories[0].id })}><Plus size={16} />新增费用</button>
      </header>
      <div className="budget-stats">
        <div>总金额<strong>{money(totals.total)}</strong></div>
        <div>已付款<strong>{money(totals.paid)}</strong></div>
        <div>待付款<strong>{money(totals.unpaid)}</strong></div>
      </div>
      {(totals.pending > 0 || totals.refund > 0 || payers.length > 0) && <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {totals.pending > 0 && <span>{totals.pending} 项待报价，已付定金计入已付款，暂不计总额和尾款</span>}
        {totals.refund > 0 && <strong className="text-[#a44861]">待退款 {money(totals.refund)}</strong>}
        {payers.length > 0 && <details><summary>按付款人查看净支出</summary>{payers.map(([name, sum]) => <p key={name}>{name}　{money(sum)}</p>)}</details>}
      </div>}
      {!!reminders.length && <section className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        <h3 className="font-semibold mb-1">付款提醒 · 已逾期及未来 7 天</h3>
        {reminders.map(i => <button key={i.id} disabled={busy} onClick={() => start({ kind: 'payment', item: i })}>
          {i.due}　{i.name}　{i.price === null ? '待报价' : money(balance(i).unpaid)} · {dueReminder(i, today)}
        </button>)}
      </section>}
      {stale && <p role="alert">协作者已更改这条记录，请保留输入后关闭编辑，重新核对。</p>}
      {error && <p role="alert">{error}</p>}
      {!budget.categories.length && <button onClick={() => setManaging(true)}>添加第一个分类</button>}
      <table className="budget-table" onChangeCapture={() => { dirty.current = true }} aria-label="婚礼费用明细">
        <thead><tr><th>分类 / 费用项目</th><th>总金额</th><th>已付款</th><th>待付款</th><th>操作</th></tr></thead>
        {budget.categories.map(category => {
          const items = budget.items.filter(i => i.categoryId === category.id)
          const subtotal = summary(items)
          const closed = collapsed.includes(category.id)
          const adding = editor?.kind === 'add' && editor.category === category.id
          const active = adding || (editor && editor.kind !== 'add' && editor.item.categoryId === category.id)
          return <tbody key={category.id}>
            <tr className={items.length ? 'budget-group' : 'budget-group empty'}>
              <th scope="row"><button disabled={!!active || !items.length} aria-expanded={!closed && !!items.length} onClick={() => setCollapsed(closed ? collapsed.filter(id => id !== category.id) : [...collapsed, category.id])}>
                {!!items.length && (closed ? <ChevronRight size={16} /> : <ChevronDown size={16} />)}{category.name}{!!items.length && <small>（{items.length}）</small>}
              </button></th>
              <td data-label="总金额">{items.length ? money(subtotal.total) : '—'}{subtotal.pending > 0 && <small>{subtotal.pending} 项待报价</small>}</td>
              <td data-label="已付款">{items.length ? money(subtotal.paid) : '—'}</td>
              <td data-label="待付款">{items.length ? money(subtotal.unpaid) : '—'}{subtotal.refund > 0 && <small>待退 {money(subtotal.refund)}</small>}</td>
              <td><button aria-label={`为${category.name}添加费用`} disabled={busy} onClick={() => start({ kind: 'add', category: category.id })}><Plus size={16} /><span className="hidden sm:inline">添加</span></button></td>
            </tr>
            {adding && <tr className="editing"><td colSpan={5}><ExpenseForm categories={budget.categories} category={category.id} counts={counts} close={() => start(null)} save={save} disabled={busy || !!stale} /></td></tr>}
            {!closed && items.map(i => {
              const b = balance(i)
              const editing = editor && editor.kind !== 'add' && editor.item.id === i.id ? editor : null
              const linked = i.source !== 'manual' ? counts[i.source] : null
              return <Fragment key={i.id}>
                <tr className="expense">
                  <td><button onClick={() => start({ kind: 'edit', item: i })}>{i.name} <Pencil size={13} /></button>
                    {i.quantity !== null && <small>{i.price === null ? '待报价' : money(i.price)} × {i.quantity}{i.unit}</small>}
                    {i.vendor && <small>{i.vendor}</small>}{i.notes && <small>{i.notes}</small>}
                    {linked !== null && linked !== i.quantity && <button className="update-count" onClick={() => start({ kind: 'edit', item: i })}>数量有更新 · {i.quantity} → {linked}</button>}
                  </td>
                  <td data-label="总金额">{b.total === null ? '待报价' : money(b.total)}</td>
                  <td data-label="已付款"><button aria-label={i.name + '付款流水'} onClick={() => start({ kind: 'payment', item: i })}>{money(b.paid)}</button></td>
                  <td data-label={b.refund ? '待退款' : '待付款'}>{b.total === null ? '—' : b.refund ? <><span className="hidden sm:inline">待退 </span>{money(b.refund)}</> : b.unpaid ? money(b.unpaid) : '已付清'}
                    {i.due && (b.unpaid > 0 || b.total === null) && <small>{i.due}</small>}</td>
                  <td><button aria-label={`为${i.name}记账`} onClick={() => start({ kind: 'payment', item: i })}>记账</button></td>
                </tr>
                {editing && <tr className="editing"><td colSpan={5}>
                  {editing.kind === 'edit' ? <ExpenseForm item={editing.item} categories={budget.categories} category={category.id} counts={counts} close={() => start(null)} save={save} disabled={busy || !!stale} />
                    : <Payments item={editing.item} save={save} disabled={busy || !!stale} close={() => start(null)} />}
                </td></tr>}
              </Fragment>
            })}
          </tbody>
        })}
      </table>
      {stale && <button onClick={() => start(null)}>关闭过期编辑</button>}
      {managing && <Categories budget={budget} close={() => setManaging(false)} />}
    </div>
  </div>
}

type EditorProps = { save: Save; close(): void; disabled: boolean }

function ExpenseForm({ item, categories, category, counts, save, close, disabled }: EditorProps & {
  item?: Expense; category: string; categories: Category[]; counts: Counts
}) {
  const [source, setSource] = useState<QuantitySource>(item?.source ?? 'manual')
  const [multiply, setMultiply] = useState(item?.quantity != null)
  const [quantity, setQuantity] = useState(String(item?.quantity ?? 1))
  const [unit, setUnit] = useState(item?.unit ?? '')
  const [price, setPrice] = useState(item?.price == null ? '' : String(item.price / 100))
  const [message, setMessage] = useState('')
  const cents = parsePrice(price)
  const total = cents === null ? null : cents * (multiply ? Number(quantity) : 1)
  const valid = (total === null || Number.isSafeInteger(total)) && (!multiply || /^\d+$/.test(quantity) && Number.isSafeInteger(Number(quantity)))
  return <form className="budget-editor" aria-label="费用明细" onSubmit={async e => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    if (!field('name') || !valid) { setMessage('请填写项目名称、非负整数数量和最多两位小数的金额。'); return }
    const payload: ExpenseFields = { id: item?.id ?? crypto.randomUUID(), categoryId: field('category'), name: field('name'),
      vendor: field('vendor'), notes: field('notes'), due: field('due'), price: cents, quantity: multiply ? Number(quantity) : null,
      unit: multiply ? unit.trim() : '', source: multiply ? source : 'manual' }
    if (await save(item ? 'budget.update' : 'budget.add', payload, item)) close()
  }}>
    <label>费用项目<input autoFocus required name="name" defaultValue={item?.name} maxLength={100} placeholder="如正式婚宴" /></label>
    <label>分类<select name="category" defaultValue={category}>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label>计价方式<select value={multiply ? 'unit' : 'direct'} onChange={e => setMultiply(e.target.value === 'unit')}>
      <option value="direct">直接填总价</option><option value="unit">单价 × 数量</option>
    </select></label>
    <label>{multiply ? '单价（元）' : '总金额（元）'}<input inputMode="decimal" value={price} placeholder="留空待报价" onChange={e => setPrice(e.target.value)} /></label>
    {multiply && <>
      <label>数量来源<select value={source} onChange={e => {
        const s = e.target.value as QuantitySource
        setSource(s)
        if (s !== 'manual') { setQuantity(String(counts[s])); setUnit(unitFor(s)) }
      }}>{Object.entries(quantityLabels).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      <label>数量<input inputMode="numeric" required value={quantity} readOnly={source !== 'manual'} onChange={e => setQuantity(e.target.value)} /></label>
      <label>单位<input value={unit} maxLength={12} onChange={e => setUnit(e.target.value)} placeholder="桌、份、间夜" /></label>
      {source !== 'manual' && Number(quantity) !== counts[source] && <button type="button" onClick={() => setQuantity(String(counts[source]))}>采用最新数量 {counts[source]}</button>}
    </>}
    <label>下次付款日期<input type="date" name="due" defaultValue={item?.due} /></label>
    <label>供应商<input name="vendor" maxLength={100} defaultValue={item?.vendor} /></label>
    <label className="wide">备注<input name="notes" maxLength={500} defaultValue={item?.notes} /></label>
    <div className="editor-actions">
      <strong>{!valid ? '请核对金额和数量' : total === null ? '待报价' : '合计 ' + money(total)}</strong>
      {item && <button type="button" disabled={disabled} onClick={async () => {
        if (item.payments.length) { setMessage('有付款流水的项目不能直接删除，请先核对流水。'); return }
        if (confirm(`确认删除费用“${item.name}”？`) && await save('budget.delete', { id: item.id }, item)) close()
      }}>删除费用</button>}
      <button type="button" onClick={close}>取消</button>
      <button className="primary" disabled={disabled || !valid}>保存费用</button>
    </div>
    {message && <p role="alert">{message}</p>}
  </form>
}

function Payments({ item, save, close, disabled }: EditorProps & { item: Expense }) {
  const [refund, setRefund] = useState(false)
  const [message, setMessage] = useState('')
  const b = balance(item)
  return <form className="budget-editor" aria-label="付款流水" onSubmit={async e => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '').trim()
    const amount = parsePrice(field('amount'))
    if (!amount || !Number.isSafeInteger(amount)) { setMessage('请输入大于零的金额，最多两位小数。'); return }
    if (refund && amount > b.paid) { setMessage('退款金额不能超过该项已付款。'); return }
    const payment = { id: crypto.randomUUID(), amount, date: field('date'), payer: field('payer'), refund, note: field('note') }
    if (await save('budget.payment', { id: item.id, payment }, item)) close()
  }}>
    <div className="ledger-history">
      <strong>{item.name} · 付款流水</strong>
      {item.payments.map(p => <div key={p.id}>
        <span>{p.date}　{p.payer || '未指定'}　{p.refund ? '退款' : '付款'} {money(p.amount)}　{p.note}</span>
        <button type="button" disabled={disabled} onClick={async () => {
          if (!p.refund && p.amount > b.paid) { setMessage('请先核对已登记的退款，删除后净付款不能为负。'); return }
          if (confirm(`删除 ${p.date} 的${p.refund ? '退款' : '付款'} ${money(p.amount)}？此操作不可撤销。`) &&
            await save('budget.removePayment', { id: item.id, paymentId: p.id }, item)) close()
        }}>删除流水</button>
      </div>)}
    </div>
    <label>收支类型<select value={refund ? 'refund' : 'pay'} onChange={e => setRefund(e.target.value === 'refund')}>
      <option value="pay">付款</option><option value="refund">退款</option>
    </select></label>
    <label>金额（元）<input autoFocus required name="amount" inputMode="decimal" placeholder="0.00" /></label>
    <label>日期<input type="date" name="date" required defaultValue={todayCN()} /></label>
    <label>付款人<input list="budget-payers" name="payer" maxLength={100} placeholder="选填或输入" /></label>
    <datalist id="budget-payers">{['新郎', '新娘', '新郎父母', '新娘父母', '双方共同'].map(s => <option key={s} value={s} />)}</datalist>
    <label className="wide">备注<input name="note" placeholder="如定金、尾款" maxLength={500} /></label>
    <div className="editor-actions">
      <span>已付款 {money(b.paid)}{b.refund > 0 ? ' · 待退款 ' + money(b.refund) : b.total !== null && ' · 待付款 ' + money(b.unpaid)}</span>
      <button type="button" onClick={close}>取消</button>
      <button className="primary" disabled={disabled}>{refund ? '登记退款' : '登记付款'}</button>
    </div>
    {message && <p role="alert">{message}</p>}
  </form>
}

function Categories({ budget, close }: { budget: Budget; close(): void }) {
  const repo = useContext(RepositoryContext)!
  const [revision] = useState(budget.revision)
  const [original] = useState(budget.categories)
  const [rows, setRows] = useState(budget.categories)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function cancel() {
    if (!busy && (JSON.stringify(rows) === JSON.stringify(original) || confirm('放弃未保存的分类修改？'))) close()
  }
  function move(from: number, to: number) {
    const next = rows.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setRows(next)
  }
  return <FusionDialog label="管理费用分类" onClose={cancel}>
    <section className="budget-categories">
      <h2>管理费用分类</h2>
      <p className="text-sm text-gray-500">有费用的分类需先移走明细，才能删除。</p>
      {rows.map((row, i) => <div key={row.id}>
        <input className="min-w-0 flex-1 border" maxLength={40} aria-label={`分类 ${i + 1}`} value={row.name} onChange={e => setRows(rows.map(r => r.id === row.id ? { ...r, name: e.target.value } : r))} />
        <button disabled={!i} aria-label={'上移' + row.name} onClick={() => move(i, i - 1)}><ArrowUp size={16} /></button>
        <button disabled={i === rows.length - 1} aria-label={'下移' + row.name} onClick={() => move(i, i + 1)}><ArrowDown size={16} /></button>
        <button disabled={budget.items.some(item => item.categoryId === row.id)} aria-label={'删除分类' + row.name} onClick={() => setRows(rows.filter(r => r.id !== row.id))}><Trash2 size={16} /></button>
      </div>)}
      <div className="sticky bottom-0 bg-white py-2 flex-wrap">
        {error && <p role="alert" className="w-full">{error}</p>}
        <button className="mr-auto" onClick={() => {
          setRows([...rows, { id: crypto.randomUUID(), name: '' }])
          requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.budget-categories div:nth-last-child(2) input')?.focus())
        }}>添加分类</button>
        <button disabled={busy} onClick={cancel}>取消</button>
        <button disabled={busy} onClick={async () => {
          const categories = rows.map(c => ({ ...c, name: c.name.trim() }))
          if (categories.some(c => !c.name) || new Set(categories.map(c => c.name)).size !== rows.length) {
            setError('分类名称不能为空或重复。')
            return
          }
          setBusy(true)
          if (await repo.dispatchLocal('budget.categories', { categories }, { categories: revision })) close()
          else { setError('未能保存，请重新核对分类与费用。'); setBusy(false) }
        }}>保存分类</button>
      </div>
    </section>
  </FusionDialog>
}
