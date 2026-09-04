// Screenshot every screen of the mock build at phone size (390x844).
// Usage: npm run build:mock && node scripts/screenshots.mjs   (CHROME_PATH=... to use a specific Chromium)
import { chromium } from '@playwright/test'
import { createServer } from 'http'
import { readFileSync, existsSync, statSync, mkdirSync } from 'fs'
import { join, extname } from 'path'

const root = new URL('../dist-mock', import.meta.url).pathname
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' }
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  let p = join(root, url.pathname)
  if (!existsSync(p) || statSync(p).isDirectory()) p = join(root, 'index.html')
  res.setHeader('content-type', types[extname(p)] ?? 'application/octet-stream')
  res.end(readFileSync(p))
}).listen(4173)

mkdirSync('shots', { recursive: true })
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light', timezoneId: 'Asia/Kolkata' })
const page = await ctx.newPage()
const errors = []
page.on('pageerror', e => errors.push(String(e)))
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })

async function shot(name, path, actions) {
 try {
  await page.goto('http://localhost:4173' + path, { waitUntil: 'networkidle' })
  await page.waitForTimeout(600)
  if (actions) await actions()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `shots/${name}.png`, fullPage: true })
  console.log('shot', name)
 } catch (e) { console.log('FAILED', name, String(e).split('\n')[0]) }
}

await shot('s1-signin', '/?as=c&signedout=1')
await shot('s3-myzone-c', '/zone?as=c')
await shot('s5-start-sheet', '/zone?as=c', async () => { await page.locator('button.btn.sm.p:not([disabled])', { hasText: 'START' }).first().click() })
await shot('s3-todemo-sheet', '/zone?as=c', async () => { await page.getByRole('button', { name: 'To demo…' }).first().click() })
await shot('s3b-undo', '/zone?as=c', async () => { await page.getByRole('button', { name: 'DONE' }).first().click(); await page.waitForTimeout(500) })
await shot('s4-intro-a', '/zone?as=a')
await shot('s9-demo-host', '/zone?as=c', async () => { const t = page.getByRole('tab', { name: 'Demo host' }); if (await t.count()) await t.click() })
await shot('s2-roster', '/roster?as=c')
await shot('s2-roster-tomorrow', '/roster?as=c', async () => { await page.getByRole('tab').nth(1).click(); await page.waitForTimeout(500) })
await shot('s2-book-sheet', '/roster?as=c', async () => { await page.getByRole('tab').nth(1).click(); await page.waitForTimeout(500); const cells = page.locator('table.grid td:not(.past):not(.ok):not(.me):not(.pend)'); await cells.first().click() })
await shot('s6-dashboard', '/dashboard?as=c')
await shot('s8-admin-day', '/admin?as=admin')
await shot('s7-admin-batches', '/admin?as=admin', async () => { await page.getByRole('tab', { name: 'Batches' }).click() })
await shot('s7-admin-settings', '/admin?as=admin', async () => { await page.getByRole('tab', { name: 'Settings' }).click() })

// dark theme sample
const dark = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, colorScheme: 'dark', timezoneId: 'Asia/Kolkata' })
const dp = await dark.newPage()
await dp.goto('http://localhost:4173/zone?as=c', { waitUntil: 'networkidle' }); await dp.waitForTimeout(700)
await dp.screenshot({ path: 'shots/s3-myzone-dark.png', fullPage: true }); console.log('shot s3-myzone-dark')

console.log('errors:', errors.length ? errors : 'none')
await browser.close(); server.close()
