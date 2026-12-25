// Real App + disposable local fixture; no cloud credentials, CDP, traces or HAR.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const port = 4196
const origin = `http://127.0.0.1:${port}`
const output = process.env.MAIN_FLOW_ARTIFACT_DIR
  ? resolve(process.env.MAIN_FLOW_ARTIFACT_DIR)
  : await mkdtemp(resolve(tmpdir(), 'planner-main-flow-e2e-'))
// An explicit directory must be fresh: never upload or overwrite prior-run evidence.
if (process.env.MAIN_FLOW_ARTIFACT_DIR) await mkdir(output, { recursive: false })
console.log('Artifacts: ' + output)
const results = []
let stage = 'startup', failureCode = 'BROWSER_ASSERTION_FAILED', browser, fixture, context, page
const report = { scope: 'real App + local fictitious gateway; isolated Chromium', baseline: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), startedAt: new Date().toISOString(), results }
async function wait(check, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return
    await new Promise(r => setTimeout(r, 100))
  }
  throw Error('CONDITION_TIMEOUT')
}
async function step(name, run) {
  stage = name
  const start = Date.now()
  await run()
  results.push({ name, status: 'passed', elapsedMs: Date.now() - start })
  console.log(`PASS ${name}`)
}
const button = (name, target = page) => target.getByRole('button', { name, exact: true })
async function navigate(label, target = page) {
  await target.getByRole('link', { name: label, exact: true }).click()
}
async function screenshot(name) {
  // Browser chrome/URL/clipboard/storage are never captured. Mask any access panel.
  await page.screenshot({ path: resolve(output, `main-flow-e2e-${name}.png`), fullPage: true, mask: [page.locator('input[type="password"]'), page.getByRole('region', { name: '协作链接管理' })] })
}
async function queueSummary(target = page) {
  return target.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('wedding-planner-fusion-drafts')
    request.onerror = () => reject(Error('QUEUE_READ_FAILED'))
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('outbox', 'readonly')
      const rows = tx.objectStore('outbox').getAll()
      tx.oncomplete = () => {
        resolve(rows.result.map(row => ({ operationId: row.command.operationId, type: row.command.type })))
        db.close()
      }
      tx.onabort = () => { db.close(); reject(Error('QUEUE_READ_FAILED')) }
    }
  }))
}
async function serverRead(target, link) {
  // Read-only normal gateway API. Secret remains inside the isolated page/closure.
  return target.evaluate(async link => {
    const url = new URL(link)
    const response = await fetch('/__sol_s03_gateway', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'read', projectId: url.pathname.split('/')[3], secret: new URLSearchParams(url.hash.slice(1)).get('key') }) })
    const result = await response.json()
    if (!result.ok) throw Error('LOCAL_SERVER_READ_FAILED')
    return { data: { guests: Object.values(result.value.data.guests), tables: Object.values(result.value.data.tables), rooms: Object.values(result.value.data.rooms) }, notes: result.value.notes, snapshotRevision: result.value.snapshotRevision }
  }, link)
}
async function addGuest(name, phone = '') {
  await page.getByLabel('宾客姓名', { exact: true }).fill(name)
  await page.getByLabel('宾客电话', { exact: true }).fill(phone)
  await button('添加').click()
  await wait(async () => await page.getByLabel(`${name}的住宿需求`).count() === 1)
}
async function night(year, month, day) {
  await button('添加日期').click()
  const heading = page.getByText(/^[0-9]{4} 年 [0-9]+ 月$/)
  for (let i = 0; i < 48; i++) {
    const match = (await heading.textContent()).match(/([0-9]+) 年 ([0-9]+) 月/)
    const delta = year * 12 + month - (Number(match[1]) * 12 + Number(match[2]))
    if (!delta) break
    await heading.locator('..').getByRole('button').nth(delta > 0 ? 1 : 0).click()
  }
  assert.equal(await heading.textContent(), `${year} 年 ${month} 月`)
  await heading.locator('../..').getByRole('button', { name: String(day), exact: true }).click()
}
async function verifyNights(target = page, shared = true) {
  for (const [label, room] of [['12.31', shared ? '标间3' : '标间1'], ['1.1', shared ? '标间3' : '标间2']]) {
    await target.getByRole('button', { name: label, exact: true }).click()
    await wait(async () => (await target.getByText('当晚安排人数', { exact: true }).locator('..').innerText()).split('\n')[0] === (shared ? '2' : '1'))
    assert.equal((await target.getByText('当晚房间数', { exact: true }).locator('..').innerText()).split('\n')[0], '1')
    assert.deepEqual(await target.getByLabel('房号', { exact: true }).evaluateAll(inputs => inputs.map(input => input.value)), [room])
  }
  await target.getByRole('button', { name: '全部', exact: true }).first().click()
}

try {
  // Never attach to or stop a pre-existing 4196 service.
  await new Promise((res, rej) => {
    const probe = createServer()
    probe.once('error', () => { failureCode = 'PORT_4196_UNAVAILABLE'; rej(Error(failureCode)) })
    probe.listen(port, '127.0.0.1', () => probe.close(res))
  })
  const modulePath = process.env.PLAYWRIGHT_MODULE_PATH
  failureCode = 'PLAYWRIGHT_MODULE_UNAVAILABLE'
  const { chromium } = await import(modulePath ? pathToFileURL(resolve(modulePath)).href : 'playwright')
  failureCode = 'FIXTURE_START_FAILED'
  fixture = spawn(process.execPath, ['--experimental-strip-types', 'scripts/fusion/sol-s03-main-flow.mjs'], { stdio: ['ignore', 'ignore', 'ignore'], env: { ...process.env, S03_PORT: String(port) } })
  let fixtureStopped = false
  fixture.once('exit', () => { fixtureStopped = true })
  await wait(async () => {
    if (fixtureStopped) throw Error('FIXTURE_START_FAILED')
    try { return (await fetch(`${origin}/fusion`)).ok } catch { return false }
  })
  failureCode = 'CHROMIUM_LAUNCH_FAILED'
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) })
  report.browserVersion = browser.version()
  failureCode = 'BROWSER_ASSERTION_FAILED'
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] })
  page = await context.newPage()
  page.setDefaultTimeout(15000)
  // Bound the browser to this local fixture; no external requests/credentials.
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    return url.origin === origin || ['data:', 'blob:'].includes(url.protocol) ? route.continue() : route.abort()
  })
  let collaborationLink
  await step('create-project', async () => {
    await page.goto(`${origin}/fusion`)
    await page.getByLabel('新项目名称').fill('自动回归虚构项目')
    await button('新建独立项目').click()
    await button('复制协作链接').click()
    await page.getByText('已在复制前核对有效协作链接，可分享给家人。', { exact: true }).waitFor()
    collaborationLink = await page.evaluate(() => navigator.clipboard.readText())
    assert.ok(collaborationLink.startsWith(`${origin}/fusion/p/`) && /#key=[a-f0-9]{64}$/.test(collaborationLink))
    await button('打开项目').click()
    await page.getByRole('link', { name: '宾客名单', exact: true }).waitFor()
  })
  await step('guests-leading-zero', async () => {
    await navigate('宾客名单')
    await addGuest('虚构甲', '00123456789')
    await addGuest('虚构乙')
    await page.getByText('00123456789', { exact: true }).waitFor()
    await screenshot('guests')
  })
  await step('seating-visible-canvas', async () => {
    await navigate('座位安排')
    stage = 'seating/add-table'
    await page.getByRole('button', { name: /10人.*点击添加到画布/ }).click()
    await page.getByText('桌数：1 桌', { exact: true }).waitFor()
    // Newly added table is centered in the visible canvas. Click the real canvas;
    // no React/Konva state or store mutation is used to select a table.
    stage = 'seating/select-canvas-table'
    await page.getByTitle('定位所有桌子', { exact: true }).click()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const canvas = page.locator('.konvajs-content canvas').first()
    const box = await canvas.boundingBox()
    assert.ok(box && box.width > 0 && box.height > 0)
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    stage = 'seating/edit-table-name'
    await page.getByLabel('桌名', { exact: true }).fill('虚构桌01')
    await button('保存桌名').click()
    stage = 'seating/assign-guest'
    await button('分配宾客').click()
    await page.getByRole('button', { name: /^虚构甲/ }).click()
    await page.getByText('10 人桌 · 已坐 1 人', { exact: false }).waitFor()
    await screenshot('seating')
  })
  await step('stay-room-nights', async () => {
    await navigate('住宿安排')
    await night(2026, 12, 31)
    await night(2027, 1, 1)
    async function arrange(names, dates, moveNights = false) {
      await button('添加标间').click()
      const dialog = page.getByRole('dialog', { name: '房间住宿安排' })
      await dialog.getByText('选择宾客和住宿时间。', { exact: true }).waitFor()
      for (const name of names) await dialog.locator('label').filter({ hasText: name }).getByRole('checkbox').check()
      for (const date of dates) await dialog.getByRole('checkbox', { name: date, exact: true }).check()
      const ordinary = dialog.getByRole('button', { name: '确认整批安排', exact: true })
      if (moveNights) {
        assert.equal(await ordinary.count(), 0)
        await dialog.getByRole('button', { name: '移入所选晚次', exact: true }).click()
      } else await ordinary.click()
      await dialog.waitFor({ state: 'hidden' })
      await page.locator('.planner-sync[data-state="synced"]').waitFor()
    }
    await arrange(['虚构甲'], ['2026-12-31'])
    await arrange(['虚构乙'], ['2027-01-01'])
    await verifyNights(page, false)
    const split = await serverRead(page, collaborationLink)
    assert.deepEqual(split.data.rooms.map(room => [room.label, split.data.guests.find(g => g.roomId === room.id).stayDates]), [['标间1', ['2026-12-31']], ['标间2', ['2027-01-01']]])
    await arrange(['虚构甲', '虚构乙'], ['2026-12-31', '2027-01-01'], true)
    await verifyNights()
    const shared = await serverRead(page, collaborationLink), room = shared.data.rooms.find(room => room.label === '标间3')
    assert.ok(shared.data.guests.every(g => JSON.stringify(g.stayDates) === JSON.stringify(['2026-12-31', '2027-01-01'])))
    assert.ok(shared.data.guests.every(guest => guest.roomId === room.id && guest.attendance === 'pending'))
    report.roomNights = { independentRoomsByNight: true, sharedRoomCountsOnceEachNight: true, emptyPreviousRoomsExcluded: true, attendancePreserved: true }
    await screenshot('stay')
  })
  await step('notes-and-refresh', async () => {
    await navigate('备婚笔记')
    await button('酒店').click()
    await button('写笔记').click()
    await page.getByLabel('笔记标题').fill('跨年安排')
    await page.getByLabel('笔记正文').fill('仅本机虚构自动回归')
    stage = 'notes/publish'
    await button('发布').click()
    await page.getByRole('region', { name: '笔记草稿编辑器' }).waitFor({ state: 'hidden' })
    await page.getByText('仅本机虚构自动回归', { exact: true }).waitFor()
    await wait(async () => (await serverRead(page, collaborationLink)).notes.some(note => note.title === '跨年安排' && note.content === '仅本机虚构自动回归'))
    await wait(async () => (await queueSummary()).length === 0)
    stage = 'notes/refresh'
    await page.reload()
    await button('酒店').click()
    await page.getByText('仅本机虚构自动回归', { exact: true }).waitFor()
    await screenshot('notes')
    stage = 'notes/recheck-modules'
    await navigate('宾客名单')
    await page.getByText('00123456789', { exact: true }).waitFor()
    await navigate('住宿安排')
    await verifyNights()
    assert.deepEqual(await page.getByLabel('房号', { exact: true }).evaluateAll(inputs => inputs.map(input => input.value)), ['标间1', '标间2', '标间3'])
    await navigate('座位安排')
    await page.getByTitle('定位所有桌子', { exact: true }).click()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const canvas = await page.locator('.konvajs-content canvas').first().boundingBox()
    await page.mouse.click(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2)
    assert.equal(await page.getByLabel('桌名', { exact: true }).inputValue(), '虚构桌01')
    await page.getByText('10 人桌 · 已坐 1 人', { exact: false }).waitFor()
  })
  await step('same-context-shared-queue', async () => {
    stage = 'shared-queue/open-second-tab'
    const second = await context.newPage()
    await second.goto(collaborationLink.replace('/seating', '/guests'))
    await second.getByLabel('虚构甲的住宿需求').waitFor()
    await navigate('宾客名单')
    await wait(async () => (await queueSummary()).length === 0)
    stage = 'shared-queue/offline-add'
    await context.setOffline(true)
    await addGuest('共享队列虚构丙')
    await wait(async () => (await queueSummary()).length === 1)
    stage = 'shared-queue/read-two-tabs'
    const queued = await queueSummary()
    assert.equal(queued.length, 1)
    assert.deepEqual(await queueSummary(second), queued)
    report.sharedQueue = { operationId: queued[0].operationId, offlinePending: queued.length }
    stage = 'shared-queue/reconnect'
    await context.setOffline(false)
    stage = 'shared-queue/reload-second'
    await second.reload()
    stage = 'shared-queue/resume-second'
    const resume = button('确认并继续同步', second)
    await second.getByRole('link', { name: '宾客名单', exact: true }).waitFor()
    if (await resume.isVisible()) await resume.click()
    stage = 'shared-queue/wait-visible-second'
    await wait(async () => await second.getByLabel('共享队列虚构丙的住宿需求').count() === 1)
    stage = 'shared-queue/wait-server'
    await wait(async () => (await serverRead(second, collaborationLink)).data.guests.some(g => g.name === '共享队列虚构丙'))
    await wait(async () => (await queueSummary(second)).length === 0)
    stage = 'shared-queue/close-first-tab'
    await page.close()
    page = second
    await page.reload()
    await page.getByLabel('共享队列虚构丙的住宿需求').waitFor()
    await wait(async () => (await queueSummary()).length === 0)
    const sharedRead = await serverRead(page, collaborationLink)
    assert.equal(sharedRead.data.guests.filter(g => g.name === '共享队列虚构丙').length, 1)
    report.sharedQueue.afterReconnectPending = 0
    report.sharedQueue.serverGuestCount = 1
    await screenshot('shared-queue')
  })
  await step('independent-context-local-collaboration', async () => {
    const independent = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    await independent.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const other = await independent.newPage()
    const stayLink = new URL(collaborationLink); stayLink.pathname = stayLink.pathname.replace(/\/(seating|guests)$/, '/stay'); await other.goto(stayLink.href)
    await verifyNights(other)
    assert.equal((await queueSummary(other)).length, 0)
    await navigate('宾客名单', other)
    await other.getByLabel('宾客姓名', { exact: true }).fill('独立协作虚构丁')
    await other.getByLabel('宾客电话', { exact: true }).fill('00012345678')
    await button('添加', other).click()
    await other.getByLabel('独立协作虚构丁的住宿需求').waitFor()
    await wait(async () => (await serverRead(other, collaborationLink)).data.guests.some(g => g.name === '独立协作虚构丁' && g.phone === '00012345678'))
    await wait(async () => (await queueSummary(other)).length === 0)
    await page.reload()
    await page.getByLabel('独立协作虚构丁的住宿需求').waitFor()
    await page.getByText('00012345678', { exact: true }).waitFor()
    const finalRead = await serverRead(other, collaborationLink)
    assert.equal(finalRead.data.guests.length, 4)
    assert.equal(finalRead.data.guests.filter(g => g.name === '独立协作虚构丁').length, 1)
    report.serverFinal = { guests: finalRead.data.guests.length, tables: finalRead.data.tables.length, rooms: finalRead.data.rooms.length, notes: finalRead.notes.length, snapshotRevision: finalRead.snapshotRevision }
    await independent.close()
    await screenshot('collaboration')
  })
  await step('edit-and-merge-roster-households', async () => {
    await navigate('宾客名单')
    const original = await serverRead(page, collaborationLink)
    const guest = page.getByRole('article', { name: '独立协作虚构丁', exact: true })
    await guest.getByRole('button', { name: '编辑 独立协作虚构丁', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '编辑宾客', exact: true })
    await editor.locator(':scope:modal').waitFor()
    const name = editor.getByLabel('宾客姓名', { exact: true })
    await wait(async () => await name.inputValue() === '独立协作虚构丁')
    await name.fill('独立协作虚构丁已编辑')
    await button('保存修改').click()
    await wait(async () => (await serverRead(page, collaborationLink)).data.guests.some(g => g.name === '独立协作虚构丁已编辑'))
    await button('合并成一户').click()
    const dialog = page.getByRole('dialog', { name: '合并成一户', exact: true })
    const pickerSearch = dialog.getByRole('searchbox', { name: '搜索待合户宾客', exact: true })
    for (const name of ['虚构甲', '虚构乙']) {
      await pickerSearch.fill(name)
      await dialog.getByRole('checkbox', { name, exact: true }).check()
    }
    await dialog.getByLabel('户名', { exact: true }).fill('虚构整户')
    await dialog.getByRole('button', { name: '确认合并', exact: true }).click()
    const household = page.getByRole('article', { name: '虚构整户（2 人）', exact: true })
    await household.getByLabel('虚构整户整户出席状态', { exact: true }).waitFor()
    assert.equal(await household.getByLabel('虚构整户整户住宿需求').inputValue(), 'needed')
    assert.equal(await household.getByText('标间3', { exact: true }).count(), 1)
    assert.equal(await household.getByText('虚构桌01', { exact: true }).count(), 1)
    assert.equal(await household.getByRole('article').count(), 0)
    await page.getByLabel('名单排序').selectOption('table')
    await page.getByPlaceholder('搜索姓名或手机号').fill('虚构乙')
    await household.getByLabel('虚构整户整户出行方式').selectOption('driving')
    await household.getByLabel('虚构整户整户出席状态').selectOption('confirmed')
    await household.getByRole('button', { name: '展开成员', exact: true }).click()
    await household.getByLabel('虚构乙的出行方式').selectOption('rail')
    await wait(async () => await household.getByLabel('虚构整户整户出行方式').inputValue() === '')
    await wait(async () => {
      const synced = await serverRead(page, collaborationLink)
      return synced.data.guests.some(g => g.name === '虚构乙' && g.travelMode === 'rail')
    })
    const final = await serverRead(page, collaborationLink)
    const members = final.data.guests.filter(g => ['虚构甲', '虚构乙'].includes(g.name))
    assert.equal(new Set(members.map(g => g.household?.id)).size, 1)
    for (const member of members) {
      const old = original.data.guests.find(g => g.id === member.id)
      assert.deepEqual([member.tableId, member.seatIndex, member.roomId, member.stayDates, member.group],
        [old.tableId, old.seatIndex, old.roomId, old.stayDates, old.group])
      assert.equal(member.attendance, 'confirmed')
    }
    await page.reload()
    await household.getByLabel('虚构整户整户出行方式').waitFor()
    assert.equal(await household.getByLabel('虚构整户整户出行方式').inputValue(), '')
    assert.equal(await household.getByRole('article').count(), 0)
  })
  await step('inline-household-add-renumber-and-delete', async () => {
    for (const [width, base] of [[1440, '虚构桌面户'], [390, '虚构手机户']]) {
      await page.setViewportSize({ width, height: 900 })
      const form = page.getByRole('form', { name: '添加一户宾客', exact: true })
      const article = name => page.getByRole('article', { name, exact: true })
      const remove = async name => {
        page.once('dialog', dialog => dialog.accept())
        await button('删除 ' + name).click()
      }
      await form.getByLabel('宾客姓名').fill(base)
      await form.getByLabel('人数').fill('3')
      assert.equal(await page.locator('dialog:modal').count(), 0)
      await button('添加', form).click()
      const three = article(base + '（3 人）')
      await button('展开成员', three).click()
      await article(base + '3').waitFor()
      await remove(base + '2')
      const two = article(base + '（2 人）')
      await two.waitFor()
      assert.deepEqual(await two.getByRole('article').evaluateAll(rows => rows.map(row => row.getAttribute('aria-label'))), [base + '1', base + '2'])
      await remove(base + '1')
      await article(base).waitFor()
      await page.locator('.planner-sync[data-state="synced"]').waitFor()
      await page.reload()
      await article(base).waitFor()
      assert.equal(await article(base).getByRole('button', { name: '展开成员' }).count(), 0)
      await remove(base)
      await article(base).waitFor({ state: 'detached' })
      await form.getByLabel('宾客姓名').fill(base + '单人')
      assert.equal(await form.getByLabel('人数').inputValue(), '1')
      await button('添加', form).click()
      await article(base + '单人').waitFor()
      await remove(base + '单人')
      await article(base + '单人').waitFor({ state: 'detached' })
    }
  })
  await step('find-merged-members-by-household', async () => {
    await navigate('座位安排')
    const table = page.getByLabel('选择桌子', { exact: true })
    await table.selectOption({ index: 1 })
    await button('分配宾客').click()
    await page.getByRole('searchbox', { name: '搜索待分配宾客' }).fill('虚构整户')
    await page.getByRole('button', { name: /^虚构乙/ }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^独立协作虚构丁/ }).count(), 0)
    await navigate('住宿安排')
    await button('添加宾客').first().click()
    const picker = page.getByRole('dialog', { name: '房间住宿安排' })
    await picker.getByRole('searchbox', { name: '搜索住宿宾客' }).fill('虚构整户')
    assert.equal(await picker.locator('.planner-room-guest-row').count(), 2)
  })
  await step('add-and-seat-household-then-assign-stay', async () => {
    await button('关闭', page.getByRole('dialog', { name: '房间住宿安排' })).click()
    await navigate('座位安排')
    await page.getByLabel('选择桌子', { exact: true }).selectOption({ index: 1 })
    await button('安排第5座').click()
    await page.getByRole('searchbox', { name: '搜索待分配宾客' }).fill('虚构亲友')
    await button('新增「虚构亲友」并入座').click()
    await wait(async () => await page.getByLabel('宾客姓名').inputValue() === '虚构亲友')
    await page.getByLabel('人数', { exact: true }).fill('2')
    await button('添加并入座').click()
    await button('为虚构亲友1安排住宿').click()
    const stay = page.getByRole('dialog', { name: '安排住宿', exact: true })
    await button('新建大床房', stay).click()
    await button('2027-01-01', stay).click()
    await button('建房并安排入住', stay).click()
    await stay.waitFor({ state: 'hidden' })
    await page.locator('.planner-sync[data-state="synced"]').waitFor()
    await page.reload()
    await navigate('住宿安排')
    await page.getByRole('searchbox', { name: '查找房间' }).fill('虚构亲友1')
    await page.getByText('虚构亲友1', { exact: true }).waitFor()
    assert.equal(await button('虚构亲友1住宿2027-01-01').getAttribute('aria-pressed'), 'true')
    const nightly = page.getByRole('table', { name: '每晚用房' })
    assert.deepEqual(await nightly.locator('tbody tr').evaluateAll(rows => rows.map(row => Array.from(row.cells, cell => cell.innerText))), [
      ['2026-12-31', '1', '0', '0', '0', '1 间'],
      ['2027-01-01', '1', '1', '0', '0', '2 间'],
    ])
    await button('1.1').click()
    await button('复制给酒店').click()
    await button('已复制').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
      '酒店用房统计', '', '【连住】', '2026年12月31日、2027年1月1日（2晚） 共 1 间', '标间 1 间',
      '', '【单晚】', '2027年1月1日 共 1 间', '大床房 1 间',
    ].join('\n'))
    await nightly.scrollIntoViewIfNeeded()
    await screenshot('nightly-rooms')
    const saved = await serverRead(page, collaborationLink)
    const people = saved.data.guests.filter(g => g.name.startsWith('虚构亲友')).sort((a, b) => a.name.localeCompare(b.name))
    assert.deepEqual(people.map(g => g.seatIndex), [4, 5])
    assert.equal(people[0].roomId, saved.data.rooms.find(r => r.label === '大床房1').id)
    assert.equal(people[1].roomId, null)
  })
  await step('adjust-seat-and-stay-from-roster', async () => {
    await navigate('宾客名单')
    const household = page.getByRole('article', { name: '虚构亲友（2 人）', exact: true })
    await button('展开成员', household).click()
    await button('为虚构亲友2安排座位', household).click()
    const seating = page.getByRole('dialog', { name: '安排座位', exact: true })
    assert.ok(await seating.getByRole('button', { name: /^第5座/ }).isDisabled())
    await seating.getByRole('button', { name: /^第8座/ }).click()
    await button('安排到虚构桌01 · 第 8 座', seating).click()
    await button('为虚构亲友2安排住宿', household).click()
    const stay = page.getByRole('dialog', { name: '安排住宿', exact: true })
    await stay.getByRole('button', { name: /大床房1.*同户入住/ }).click()
    await button('2027-01-01', stay).click()
    await button('保存住宿安排', stay).click()
    await stay.waitFor({ state: 'hidden' })
    await page.locator('.planner-sync[data-state="synced"]').waitFor()
    await page.reload()
    await button('展开成员', household).click()
    await household.getByText('虚构桌01 · 8座', { exact: true }).waitFor()
    const saved = await serverRead(page, collaborationLink)
    const room = saved.data.rooms.find(r => r.label === '大床房1')
    const people = saved.data.guests.filter(g => g.name.startsWith('虚构亲友')).sort((a, b) => a.name.localeCompare(b.name))
    assert.deepEqual(people.map(g => g.seatIndex), [4, 7])
    assert.ok(people.every(g => g.roomId === room.id && g.stayDates.join() === '2027-01-01'))
    await household.scrollIntoViewIfNeeded()
    await screenshot('guest-arrangements')
  })
  const sync = () => page.locator('.planner-sync[data-state="synced"]').waitFor()
  await step('family-room-nightly-and-budget', async () => {
    await navigate('住宿安排')
    await page.getByLabel('大床房1的房型').selectOption('亲子房')
    await page.getByLabel('大床房1的床型').selectOption('double')
    await sync()
    await page.reload()
    assert.equal(await page.getByLabel('大床房1的床型').inputValue(), 'double')
    await sync()
    const nightly = page.getByRole('table', { name: '每晚用房' })
    assert.deepEqual(await nightly.locator('tbody tr').filter({ hasText: '2027-01-01' }).evaluate(row => Array.from(row.cells, c => c.innerText)), ['2027-01-01', '1', '0', '0', '1', '2 间'])
    await nightly.getByText(/两张 1.5m · 4 人 × 1 间/).waitFor()
    await button('复制给酒店').click()
    await button('已复制').waitFor()
    assert.ok((await page.evaluate(() => navigator.clipboard.readText())).includes('亲子房（两张 1.5m） 1 间'))
    await button('1.1').click()
    await button('复制入住名单').click()
    await button('名单已复制').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
      '住宿安排', '', '2026年12月31日、2027年1月1日 住两晚', '虚构甲、虚构乙（标间）', '',
      '2027年1月1日 住一晚', '虚构亲友1、虚构亲友2（亲子房 · 两张 1.5m）',
    ].join('\n'))
    await button('全部').first().click()
    await screenshot('family-counts')
    await night(2027, 1, 2)
    await sync()
    for (const name of ['虚构甲', '虚构乙']) {
      await button(name + '住宿2027-01-02').click()
      await sync()
    }
    await button('虚构乙住宿2026-12-31').click()
    await sync()
    await page.reload()
    await sync()
    await button('复制入住名单').click()
    await button('名单已复制').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
      '住宿安排', '', '2026年12月31日–2027年1月2日 住三晚', '虚构甲、虚构乙（1.1 入住）（标间）', '',
      '2027年1月1日 住一晚', '虚构亲友1、虚构亲友2（亲子房 · 两张 1.5m）',
    ].join('\n'))
    await page.getByRole('combobox', { name: '添加房间' }).selectOption('亲子房')
    await button('1.35m + 1.8m · 3 人').click()
    const dialog = page.getByRole('dialog', { name: '房间住宿安排' })
    await dialog.getByText(/1.35m .*3 人.*已选 0\/3/).waitFor()
    await button('关闭', dialog).click()
    await page.getByRole('searchbox', { name: '查找房间' }).fill('大床房1')
    await page.getByLabel('大床房1的床型').scrollIntoViewIfNeeded()
    await screenshot('family-beds')
    await navigate('婚礼预算')
    await button('为住宿添加费用').click()
    const form = page.getByRole('form', { name: '费用明细' })
    await form.getByLabel('费用项目').fill('虚构亲子房')
    await form.getByLabel('计价方式').selectOption('unit')
    await form.getByLabel('单价（元）').fill('399.99')
    await form.getByLabel('数量来源').selectOption('familyFour')
    assert.equal(await form.getByLabel('数量', { exact: true }).inputValue(), '1')
    await button('保存费用').click()
    await button('为虚构亲子房记账').click()
    const history = page.getByRole('form', { name: '付款流水' })
    await history.getByLabel('金额（元）').fill('500')
    await history.getByLabel('付款人').fill('新郎')
    await button('登记付款').click()
    await page.getByText('待退款 ¥100.01', { exact: true }).waitFor()
    await button('虚构亲子房付款流水').click()
    await history.getByLabel('收支类型').selectOption('refund')
    await history.getByLabel('金额（元）').fill('150')
    await history.getByLabel('付款人').fill('新郎')
    await button('登记退款').click()
    await history.waitFor({ state: 'hidden' })
    await sync()
    await page.reload()
    await button('为虚构亲子房记账').waitFor()
    assert.deepEqual(await page.locator('.budget-stats strong').allTextContents(), ['¥399.99', '¥350', '¥49.99'])
    await page.locator('.budget-page').evaluate(e => { e.scrollTop = 0 })
    await screenshot('budget-mobile')
    await page.setViewportSize({ width: 1280, height: 900 })
    await screenshot('budget')
    await button('导出预算').click()
    const panel = page.getByRole('dialog', { name: '导出固定版本' })
    const downloaded = page.waitForEvent('download')
    await button('下载此固定版本', panel).click()
    assert.ok((await downloaded).suggestedFilename().includes('婚礼预算'))
    await button('关闭', panel).click()
  })
  await step('delete-household-and-recover-linked-quantity', async () => {
    await navigate('宾客名单')
    const group = page.getByRole('article', { name: '虚构亲友（2 人）', exact: true })
    page.once('dialog', d => d.accept())
    await button('删除整户 虚构亲友', group).click()
    await group.waitFor({ state: 'detached' })
    await sync()
    await navigate('婚礼预算')
    await page.getByText('数量有更新 · 1 → 0').waitFor()
    assert.equal(await page.locator('.budget-stats strong').first().innerText(), '¥399.99')
    await navigate('回收站')
    const deleted = page.getByRole('article').filter({ hasText: '删除整户：虚构亲友' })
    page.once('dialog', d => d.accept())
    await button('恢复此记录', deleted).click()
    await deleted.waitFor({ state: 'detached' })
    await sync()
    await navigate('宾客名单')
    await button('展开成员', group).click()
    await group.getByText('虚构桌01 · 8座', { exact: true }).waitFor()
    await navigate('婚礼预算')
    await button('为虚构亲子房记账').waitFor()
    assert.equal(await page.getByText(/数量有更新/).count(), 0)
  })
  await step('budget-category-quote-due-and-linked-approval', async () => {
    await button('管理分类').click()
    const manage = page.getByRole('dialog', { name: '管理费用分类' })
    await button('添加分类', manage).click()
    await manage.getByRole('textbox').last().fill('旅行')
    await button('上移旅行', manage).click()
    await button('保存分类', manage).click()
    await button('为旅行添加费用').click()
    const form = page.getByRole('form', { name: '费用明细' })
    await form.getByLabel('费用项目').fill('旅行住宿')
    await navigate('住宿安排')
    await button('留在页面').click()
    await button('保存费用').click()
    await page.getByText(/1 项待报价，/).waitFor()
    await button('为宴席添加费用').click()
    await form.getByLabel('费用项目').fill('婚宴')
    await form.getByLabel('计价方式').selectOption('unit')
    await form.getByLabel('单价（元）').fill('4988')
    await form.getByLabel('数量来源').selectOption('tables')
    const yesterday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(Date.now() - 86400000)
    await form.getByLabel('下次付款日期').fill(yesterday)
    await button('保存费用').click()
    await page.getByRole('button', { name: /婚宴.*已逾期/ }).waitFor()
    await sync()
    await navigate('座位安排')
    await page.getByRole('button', { name: /10人.*点击添加到画布/ }).click()
    await page.getByText('桌数：2 桌', { exact: true }).waitFor()
    await navigate('婚礼预算')
    await button('数量有更新 · 1 → 2').click()
    await button('采用最新数量 2').click()
    assert.equal(await page.locator('.budget-stats strong').first().innerText(), '¥5,387.99')
    await button('保存费用').click()
    await form.waitFor({ state: 'hidden' })
    await sync()
    await page.reload()
    await button('为旅行添加费用').waitFor()
    assert.equal(await page.locator('.budget-stats strong').first().innerText(), '¥10,375.99')
    await screenshot('budget-overview')
    await page.setViewportSize({ width: 375, height: 844 })
    await screenshot('budget-phone')
    await button('婚宴').click()
    await form.waitFor()
    await screenshot('budget-edit')
    await button('取消', form).click()
  })
  await step('budget-collaborator-pay-and-confirm', async () => {
    const other = await browser.newPage({ viewport: { width: 375, height: 800 } })
    try {
      await other.goto(collaborationLink)
      await navigate('婚礼预算', other)
      await button('为婚宴记账', other).click()
      const payments = other.getByRole('form', { name: '付款流水' })
      await payments.getByLabel('金额（元）').fill('9976')
      await payments.getByLabel('付款人').fill('新娘父母')
      await button('登记付款', other).click()
      await payments.waitFor({ state: 'hidden' })
      await other.locator('.planner-sync[data-state="synced"]').waitFor()
      await page.reload()
      await button('为婚宴记账').waitFor()
      assert.equal(await page.getByText(/付款提醒/).count(), 0)
      assert.deepEqual(await page.locator('.budget-stats strong').allTextContents(), ['¥10,375.99', '¥10,326', '¥49.99'])
    } finally { await other.close() }
  })
  report.status = 'passed'
} catch {
  if (page && stage !== 'startup') await screenshot('failure').catch(() => {})
  report.status = 'failed'
  report.failedStage = stage
  // Do not serialize Playwright errors: they can include a secret-bearing URL.
  results.push({ name: stage, status: 'failed', reason: failureCode })
  console.error(`FAIL ${stage} (details deliberately redacted)`)
  process.exitCode = 1
} finally {
  await browser?.close().catch(() => {})
  if (fixture && fixture.exitCode === null) {
    fixture.kill('SIGTERM')
    await Promise.race([new Promise(r => fixture.once('exit', r)), new Promise(r => setTimeout(r, 3000))])
    if (fixture.exitCode === null) fixture.kill('SIGKILL')
  }
  report.finishedAt = new Date().toISOString()
  await mkdir(output, { recursive: true })
  await writeFile(resolve(output, 'main-flow-e2e-report.json'), `${JSON.stringify(report, null, 2)}\n`)
}
