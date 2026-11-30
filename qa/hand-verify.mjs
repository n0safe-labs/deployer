/**
 * Hand-verification probe. Not a pass/fail runner: it performs a workflow and prints what the
 * screen says after a reload, so the map can be marked from observation.
 */
import { chromium } from '@playwright/test'

import { resolveCookie } from './auth.mjs'

const BASE = 'http://web.deployer.localhost'
const stamp = Date.now().toString(36).slice(-5)
const cookie = await resolveCookie()
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const context = await browser.newContext({ viewport: { width: 1500, height: 1100 } })
await context.addCookies([{ name: cookie.name, value: cookie.value, url: `${BASE}/` }])
const page = await context.newPage()

const say = (label, value) => console.log(`${label}: ${value}`)
const body = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ')

// 1 ── create a project, reload, does it exist?
await page.goto(`${BASE}/groups`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
await page.getByRole('button', { name: 'New project', exact: false }).first().click()
await page.getByRole('textbox', { name: 'Project name', exact: false }).fill(`hand ${stamp}`)
await page.getByRole('button', { name: 'Create project', exact: false }).first().click()
await page.waitForTimeout(4000)
const projectPath = new URL(page.url()).pathname
say('project path after create', projectPath)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
say('project visible after reload', (await body()).includes(`hand ${stamp}`))

// 2 ── change a group setting (tier), reload, does it persist?
await page.goto(`${BASE}${projectPath}?tab=settings`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3500)
const critical = page.getByRole('radio', { name: 'Critical', exact: true }).first()
await critical.click().catch((error) => say('tier click', String(error).split('\n')[0]))
const apply = page.getByRole('button', { name: 'Apply change', exact: true })
if (await apply.isVisible().catch(() => false)) await apply.click()
await page.waitForTimeout(1500)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
const tierLine = (await body()).match(/Tier[^|]{0,80}/)?.[0] ?? 'no Tier line'
say('tier after reload', tierLine)

// 3 ── create a service from an image, reload, does it exist?
await page.goto(`${BASE}${projectPath}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3000)
await page.getByRole('button', { name: 'Add service', exact: false }).first().click()
await page.getByRole('button', { name: 'Application', exact: false }).first().click()
await page.getByRole('textbox', { name: 'Service name', exact: false }).fill(`hand-api-${stamp}`)
await page.getByRole('button', { name: 'Customise components', exact: false }).first().click()
await page.waitForTimeout(600)
await page.getByRole('radio', { name: 'Image', exact: true }).click()
await page.waitForTimeout(600)
await page.getByRole('textbox', { name: 'Image', exact: true }).fill('nginx:alpine')
await page.getByRole('button', { name: 'Next: wiring', exact: false }).click()
await page.waitForTimeout(800)
await page.getByRole('button', { name: /Create service|Create as draft/ }).first().click()
await page.waitForTimeout(5000)
const servicePath = new URL(page.url()).pathname
say('service path after create', servicePath)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
say('service visible after reload', (await body()).includes(`hand-api-${stamp}`))
say('service reachable at same path', new URL(page.url()).pathname)

// 4 ── add a registry, reload, then clear storage and reload again
await page.goto(`${BASE}/settings/registries`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3500)
await page.getByRole('button', { name: 'Add registry', exact: false }).first().click()
await page.getByRole('textbox', { name: 'Name', exact: false }).fill(`hand-reg-${stamp}`)
await page.getByRole('textbox', { name: 'Address', exact: false }).fill('https://ghcr.io')
await page.getByRole('button', { name: 'Add registry', exact: false }).last().click()
await page.waitForTimeout(2500)
say('registry listed', (await body()).includes(`hand-reg-${stamp}`))
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3500)
say('registry after reload (localStorage)', (await body()).includes(`hand-reg-${stamp}`))
await page.evaluate(() => window.localStorage.clear())
await page.reload({ waitUntil: 'domcontentloaded' })
await page.waitForTimeout(3500)
say('registry after localStorage clear', (await body()).includes(`hand-reg-${stamp}`))

// 5 ── after clearing storage, does the server-backed project still exist?
await page.goto(`${BASE}${projectPath}`, { waitUntil: 'domcontentloaded' })
await page.waitForTimeout(4000)
say('project after localStorage clear', (await body()).includes(`hand ${stamp}`))
say('service after localStorage clear', (await body()).includes(`hand-api-${stamp}`))

await page.screenshot({ path: `qa/artifacts/hand-${stamp}.png`, fullPage: false })
await browser.close()
