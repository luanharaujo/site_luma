// Interaction test of the assembled site, as the iPhone home screen app uses it (no reload button):
// every part must reload when pulled down, and the cover menu must offer the duo areas only to the duo.
// Usage: node test_touch.mjs <site_dir>   (needs playwright; PLAYWRIGHT_DIR points to its node_modules)
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { extname, join, resolve } from 'node:path'

const require = createRequire(join(process.env.PLAYWRIGHT_DIR ?? process.cwd(), 'x.js'))
const { chromium, devices } = require('playwright')
const root = resolve(process.argv[2] ?? '_site')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' }

const server = createServer(async (req, res) => {
  try {
    let file = join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
    res.end(await readFile(file))
  } catch {
    res.writeHead(404).end()
  }
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const base = `http://127.0.0.1:${server.address().port}`
const browser = await chromium.launch()
let failures = 0
const check = (passed, name) => { console.log(`${passed ? 'ok  ' : 'FAIL'} ${name}`); if (!passed) failures++ }

async function open(path, { duo } = {}) {
  const context = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: undefined, serviceWorkers: 'block' })
  // nothing leaves the machine: the API is faked
  await context.route((url) => url.hostname !== '127.0.0.1', (route) =>
    duo && new URL(route.request().url()).pathname === '/eu'
      ? route.fulfill({ json: { duo_real: true }, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
      : route.abort())
  if (duo) await context.addInitScript(() => { localStorage.setItem('luma_token', 'test'); localStorage.setItem('luma_duo', '1') })
  const page = await context.newPage()
  await page.goto(base + path, { waitUntil: 'load' })
  await page.waitForTimeout(800) // the apps attach their listeners after load
  return { context, page }
}

// A real finger (CDP touch events), from near the top downwards.
async function drag(context, page, distance) {
  const cdp = await context.newCDPSession(page)
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 180, y }] })
  await touch('touchStart', 200)
  for (let i = 1; i <= 10; i++) await touch('touchMove', 200 + (distance * i) / 10)
  await touch('touchEnd')
}

async function reloads(context, page, distance) {
  await page.evaluate(() => { window.__before = true })
  await drag(context, page, distance)
  return page.waitForFunction(() => !window.__before, null, { timeout: 4000 }).then(() => true, () => false)
}

for (const path of ['/', '/treinos/', '/adm/']) {
  const { context, page } = await open(path)
  check(!(await reloads(context, page, 40)), `${path}: a short drag does not reload`)
  check(await reloads(context, page, 360), `${path}: pulling down at the top reloads`)
  await context.close()
}

{
  const { context, page } = await open('/')
  await page.locator('.logo-topo').click()
  check(await page.locator('#menu-duo').isHidden(), 'cover: visitors get no duo menu')
  await context.close()
}
{
  const { context, page } = await open('/', { duo: true })
  await page.locator('.logo-topo').click()
  for (const [label, href] of [['Cortes', '/treinos/#/duo/cortes'], ['Contabilidade', '/adm/contabilidade/']]) {
    const link = page.locator('#menu-duo a', { hasText: label })
    check(await link.isVisible() && await link.getAttribute('href') === href, `cover: duo menu has ${label}`)
  }
  await context.close()
}

await browser.close()
server.close()
process.exit(failures ? 1 : 0)
