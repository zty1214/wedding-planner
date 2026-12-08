// A disposable local project, including an imported note category and sparse seats.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'

const port = process.env.S03_PORT ?? '4398'
const origin = `http://127.0.0.1:${port}`
const fixture = spawn(process.execPath, ['--experimental-strip-types', 'scripts/fusion/sol-s03-main-flow.mjs'], {
  env: { ...process.env, S03_PORT: port, VISUAL_SCALE_FIXTURE: '1', FEEDBACK_EDITOR_FIXTURE: '1', FEEDBACK_EXPORT_FIXTURE: '1' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  await Promise.race([once(fixture.stdout, 'data'), once(fixture, 'exit').then(() => { throw Error('Fixture stopped') })])
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors = [], checks = {}
  page.on('pageerror', e => errors.push(e.message))
  const synced = () => page.locator('.planner-sync[data-state="synced"]').waitFor()
  const nav = name => page.getByRole('link', { name, exact: true }).click()
  const button = name => page.getByRole('button', { name, exact: true })
  await page.goto(origin + '/demo')
  await synced()
  await nav('宾客名单')
  const search = page.getByPlaceholder('搜索姓名或手机号')
  await search.fill(' 虚构宾客2 ')
  checks.trimmedGuestSearch = await page.getByRole('article', { name: '虚构宾客2', exact: true }).isVisible()
  await search.fill('虚构宾客2')
  let cloudReplies = 0
  await page.route('**/__sol_s03_gateway', async route => {
    if (route.request().postDataJSON().action === 'execute') {
      await delay(2000)
      const response = await route.fetch()
      cloudReplies++
      return route.fulfill({ response })
    }
    await route.continue()
  })
  const firstWrite = page.waitForRequest(req => req.url().endsWith('/__sol_s03_gateway') && req.postDataJSON()?.action === 'execute')
  await page.getByLabel('虚构宾客2的出行方式', { exact: true }).selectOption('rail')
  await firstWrite
  checks.rosterInteractiveDuringSync = await search.isEnabled() && !await page.locator('fieldset[inert]').count()
  if (checks.rosterInteractiveDuringSync) {
    await page.getByLabel('虚构宾客2的出席状态', { exact: true }).selectOption('pending')
    await page.getByText('已存本机 · 2 项待同步', { exact: true }).waitFor()
    checks.secondEditBeforeFirstReply = cloudReplies === 0
    await synced()
    await page.reload()
    await synced()
    checks.bothEditsPersisted = await page.getByLabel('虚构宾客2的出行方式', { exact: true }).inputValue() === 'rail'
      && await page.getByLabel('虚构宾客2的出席状态', { exact: true }).inputValue() === 'pending'
  }
  await synced()
  await page.unroute('**/__sol_s03_gateway')
  await nav('住宿安排')
  await page.getByLabel('房间排序', { exact: true }).waitFor()
  const todo = page.getByRole('button', { name: /^查看需要住宿·待分房/ })
  await todo.focus()
  await todo.press('Enter')
  const names = page.getByRole('dialog', { name: '需要住宿·待分房' })
  await names.waitFor()
  checks.stayTodoOpens = await names.getByRole('listitem').count() > 0
  await page.keyboard.press('Escape')
  await names.waitFor({ state: 'detached' })
  const roomType = page.getByRole('combobox', { name: '001的房型', exact: true })
  await roomType.waitFor()
  checks.editExistingRoomType = await roomType.count() === 1
  if (checks.editExistingRoomType) {
    await roomType.selectOption('大床房')
    await page.waitForFunction(() => document.querySelector('[aria-label="001的房型"]')?.value === '大床房')
    await synced()
    await page.reload()
    await synced()
    checks.roomOccupantsKept = await roomType.inputValue() === '大床房' && await page.getByRole('group', { name: '虚构宾客2住宿晚次', exact: true }).count() === 1
  }
  const roomSearch = page.getByRole('searchbox', { name: '查找房间' })
  checks.roomLookup = await roomSearch.count() === 1
  if (checks.roomLookup) {
    await roomSearch.fill(' 虚构宾客2 ')
    checks.roomLookup = await page.getByLabel('001的房型').count() === 1 && await page.getByLabel('030的房型').count() === 0
    await roomSearch.fill('没有这个入住人')
    await page.getByText('没有匹配的房间或入住人', { exact: true }).waitFor()
    await roomSearch.fill('')
  }
  await button('1.1').click()
  await button('添加宾客').first().click()
  const picker = page.getByRole('dialog', { name: '房间住宿安排' })
  await picker.getByText('选择宾客和住宿时间。', { exact: true }).waitFor()
  checks.roomPickerUsesSelectedNight = await picker.getByRole('checkbox', { name: '2027-01-01', exact: true }).isChecked()
  await picker.getByRole('button', { name: '关闭', exact: true }).click()
  await nav('座位安排')
  await page.getByLabel('选择桌子').selectOption('t14')
  const move = button('调整虚构宾客148的座次')
  await move.focus()
  await move.press('ArrowDown')
  await synced()
  checks.focusFollowsGuestIntoEmptySeat = await move.evaluate(node => document.activeElement === node)
  await nav('备婚笔记')
  await button('写笔记').click()
  const editor = page.getByRole('region', { name: '笔记草稿编辑器' })
  await editor.getByLabel('笔记标题').fill('虚构跨分类发布')
  const category = editor.getByLabel('笔记分类')
  checks.canUseExistingNoteCategory = await category.getByRole('option', { name: '备忘', exact: true }).count() === 1
  await category.selectOption('其他')
  await editor.getByRole('button', { name: '发布', exact: true }).click()
  await editor.waitFor({ state: 'detached' })
  checks.publishedNoteVisible = await page.getByRole('heading', { name: '虚构跨分类发布', exact: true }).isVisible()
  const noteSearch = page.getByRole('searchbox', { name: '搜索全部笔记' })
  checks.crossCategoryNoteSearch = await noteSearch.count() === 1
  if (checks.crossCategoryNoteSearch) {
    await noteSearch.fill('  交通、宾客到达  ')
    await page.getByRole('heading', { name: '虚构长笔记 · 完整正文', exact: true }).waitFor()
    checks.crossCategoryNoteSearch = !await page.getByRole('heading', { name: '虚构跨分类发布', exact: true }).isVisible()
    await noteSearch.fill('')
    await page.getByRole('heading', { name: '虚构跨分类发布', exact: true }).waitFor()
  }
  console.log(JSON.stringify(checks))
  assert.ok(Object.values(checks).every(Boolean), 'Interaction regressions found')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  fixture.kill('SIGTERM')
}
