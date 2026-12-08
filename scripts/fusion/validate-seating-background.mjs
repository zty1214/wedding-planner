// Local fictitious gateway only. Exercise the real UI while each cloud write takes two extra seconds.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const port = process.env.S03_PORT ?? '4397'
const origin = `http://127.0.0.1:${port}`
const fixture = spawn(process.execPath, ['--experimental-strip-types', 'scripts/fusion/sol-s03-main-flow.mjs'], {
  env: { ...process.env, S03_PORT: port, VISUAL_SCALE_FIXTURE: '1', FEEDBACK_EDITOR_FIXTURE: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await Promise.race([once(fixture.stdout, 'data'), once(fixture, 'exit').then(() => { throw Error('FIXTURE_STOPPED') })])
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1800, height: 1000 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const commands = [], timings = []
  let receipts = 0, active = 0
  await page.route('**/__sol_s03_gateway', async route => {
    const req = route.request().postDataJSON()
    if (req.action !== 'execute') return route.continue()
    commands.push(req.command.type)
    assert.equal(++active, 1, 'cloud sends must be serial')
    await delay(2000)
    const result = await route.fetch()
    assert.equal((await result.json()).ok, true)
    --active
    receipts++
    await route.fulfill({ response: result })
  })
  async function stageReady() {
    await page.locator('.konvajs-content').waitFor()
    await page.waitForFunction(() => {
      let node = document.querySelector('.konvajs-content')
      while (node) {
        let fiber = node[Object.keys(node).find(k => k.startsWith('__reactFiber'))]
        while (fiber) {
          const stage = fiber.memoizedProps?.stageRef?.current
          if (stage) { window.fixtureStage = stage; return true }
          fiber = fiber.return
        }
        node = node.parentElement
      }
      return false
    })
  }
  const tableNames = () => page.evaluate(() => window.fixtureStage.find('Text').map(t => t.text()))
  async function table(label, index) {
    return page.evaluate(({ label, index }) => {
      const stage = window.fixtureStage
      const group = stage.find('Text').find(n => n.text() === label)?.getParent()
      if (!group) return null
      const seat = index === undefined ? group : group.getChildren(n => n.getClassName() === 'Group')[index]
      const pos = seat.getAbsolutePosition(), rect = stage.content.getBoundingClientRect()
      return { x: pos.x + rect.x, y: pos.y + rect.y, text: seat.findOne('Text').text().replaceAll('\n', '') }
    }, { label, index })
  }
  async function until(check) {
    const start = performance.now()
    while (!await check()) {
      if (performance.now() - start > 1600) throw Error('Local UI waited for the cloud')
      await delay(10)
    }
  }
  let releasedAt
  async function step(label, act, ready) {
    releasedAt = undefined
    const start = performance.now()
    await act()
    const inputMs = Math.round(performance.now() - start)
    await until(ready)
    const elapsed = Math.round(performance.now() - start)
    timings.push({ label, inputMs, elapsed, ...(releasedAt ? { releaseToVisibleMs: Math.round(performance.now() - releasedAt) } : {}) })
    assert.ok(elapsed < 1800, `${label} took ${elapsed} ms`)
  }
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 6 })
    releasedAt = performance.now()
    await page.mouse.up()
  }

  await page.goto(origin + '/demo')
  await page.locator('.planner-sync[data-state="synced"]').waitFor()
  await stageReady()
  const label = '第1桌', other = '第10桌'
  await step('加桌', () => page.getByRole('button', { name: /8人桌.*点击添加到画布/ }).click(),
    async () => (await tableNames()).includes(label))
  const start = await table(label), dest = { x: start.x - 190, y: start.y - 100 }
  await step('拖动新桌', () => drag(start, dest), async () => {
    const pos = await table(label)
    return Math.abs(pos.x - dest.x) < 1 && Math.abs(pos.y - dest.y) < 1
  })
  await page.mouse.click(dest.x, dest.y)
  await page.getByRole('button', { name: '分配宾客', exact: true }).click()
  await page.getByRole('searchbox').fill('149')
  await step('搜索分配', () => page.getByRole('button', { name: /虚构宾客149 新娘朋友/ }).click(),
    async () => (await table(label, 0)).text === '虚构宾客149')
  await page.getByRole('button', { name: '关闭桌子详情' }).click()
  const original = (await table(other, 1)).text
  await step('跨桌换座', async () => drag(await table(label, 0), await table(other, 1)),
    async () => (await table(label, 0)).text === original && (await table(other, 1)).text === '虚构宾客149')
  await step('连续加桌', () => page.getByRole('button', { name: /12人桌.*点击添加到画布/ }).click(),
    async () => (await tableNames()).includes('第3桌'))
  assert.ok(receipts < timings.length - 1, 'later edits should already be visible while earlier writes remain pending')
  const pendingWhenDone = await page.locator('.planner-sync').innerText()
  assert.match(pendingWhenDone, /待同步/)
  await page.locator('.planner-sync[data-state="synced"]').waitFor({ timeout: 25000 })
  assert.deepEqual(commands, ['table.add', 'table.update', 'guest.assign', 'guest.swapSeats', 'table.add'])
  await page.reload()
  await page.locator('.planner-sync[data-state="synced"]').waitFor()
  await stageReady()
  const saved = await table(label)
  assert.ok(Math.abs(saved.x - dest.x) < 1 && Math.abs(saved.y - dest.y) < 1)
  assert.ok((await tableNames()).includes('第3桌'))
  assert.equal((await table(label, 0)).text, original)
  assert.equal((await table(other, 1)).text, '虚构宾客149')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ simulatedWriteDelayMs: 2000, timings, pendingWhenDone, commands, reloadVerified: true }))
} finally {
  await browser?.close()
  fixture.kill('SIGTERM')
}
