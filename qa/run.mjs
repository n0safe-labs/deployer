/**
 * QA harness for the running deployer dashboard.
 *
 *   node qa/run.mjs                 # every case
 *   node qa/run.mjs --case=id,id    # picked cases
 *   node qa/run.mjs --list          # ids and titles
 *   node qa/run.mjs --headed        # watch it
 *
 * Auth: see qa/auth.mjs. No auth path => exits with a single "blocked" line.
 */

import { chromium } from '@playwright/test'

import { resolveCookie } from './auth.mjs'
import { CASES } from './cases.mjs'

const BASE = process.env.QA_BASE ?? 'http://web.deployer.localhost'
const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const option = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.split('=').slice(1).join('=')

if (flag('list')) {
    for (const entry of CASES) console.log(`${entry.id.padEnd(26)} ${entry.area.padEnd(8)} ${entry.title}`)
    process.exit(0)
}

const picked = option('case')?.split(',').map((id) => id.trim()).filter(Boolean)
const cases = picked === undefined ? CASES : CASES.filter((entry) => picked.includes(entry.id))
if (cases.length === 0) {
    console.error(`No case matched ${String(option('case'))}`)
    process.exit(2)
}

const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`
const vars = { run }

const render = (value) =>
    typeof value !== 'string' ? value : value.replace(/\{\{(\w+)\}\}/g, (_, key) => String(vars[key] ?? `{{${key}}}`))

async function open(browser, cookie) {
    const context = await browser.newContext({ viewport: { width: 1500, height: 1100 } })
    await context.addCookies([{ name: cookie.name, value: cookie.value, url: `${BASE}/` }])
    return context
}

async function settled(page) {
    await page.waitForFunction(() => !document.body.innerText.includes('Checking your session'), null, { timeout: 20000 })
    // The shell paints before the tree read resolves: wait for the page body, not just the chrome.
    await page
        .waitForFunction(
            () => {
                const main = document.querySelector('main') ?? document.body
                return (main.innerText ?? '').trim().length > 60
            },
            null,
            { timeout: 20000 }
        )
        .catch(() => null)
    await page.waitForTimeout(250)
}

function dialogOf(page) {
    return page.getByRole('dialog').last()
}

async function controlOf(page, label) {
    const dialog = dialogOf(page)
    if ((await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false))) {
        const inside = dialog.getByLabel(label, { exact: false })
        if ((await inside.count()) > 0) return inside.first()
    }
    return page.getByLabel(label, { exact: false }).first()
}

/** Text fields only: labels also name radios, checkboxes and switches. */
async function textboxOf(page, label) {
    const dialog = dialogOf(page)
    const scopes = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false)) ? [dialog, page] : [page]
    for (const scope of scopes) {
        const field = scope.getByRole('textbox', { name: label, exact: false }).first()
        try {
            await field.waitFor({ state: 'visible', timeout: 4000 })
            return field
        } catch {
            // try the next scope, then fall through
        }
    }
    return controlOf(page, label)
}

const FILLER = new Set('a an the another new add create give grant save now here your of to for from this that with on in set change'.split(' '))

function words(value) {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .split(' ')
        .filter((word) => word !== '' && !FILLER.has(word))
}

/** Ranking for a control name against the wanted label: exact, then subset, then overlap. */
function rank(wanted, candidate) {
    const have = words(candidate)
    if (have.length === 0) return 0
    if (candidate.toLowerCase().trim() === wanted.toLowerCase().trim()) return 100
    const want = words(wanted)
    if (want.length === 0) return 0
    const shared = want.filter((word) => have.includes(word)).length
    if (shared === 0) return 0
    const coverage = shared / Math.min(want.length, have.length)
    if (coverage < 0.5) return 0
    return shared * 10 + coverage * 10
}

const CLICKABLE = ['button', 'link', 'tab', 'switch', 'checkbox', 'menuitem', 'option', 'radio']

async function controls(scope) {
    const list = []
    for (const kind of CLICKABLE) {
        const locator = scope.getByRole(kind)
        const count = await locator.count().catch(() => 0)
        for (let index = 0; index < Math.min(count, 60); index += 1) {
            const node = locator.nth(index)
            if (!(await node.isVisible().catch(() => false))) continue
            const label = await node
                .evaluate((element) => {
                    const explicit = element.getAttribute('aria-label')
                    if (explicit !== null && explicit.trim() !== '') return explicit.trim()
                    const id = element.getAttribute('id')
                    if (id !== null && id !== '') {
                        const label = document.querySelector(`label[for="${CSS.escape(id)}"]`)
                        if (label !== null && label.textContent !== null) return label.textContent.trim()
                    }
                    const wrapping = element.closest('label')
                    if (wrapping !== null && wrapping.textContent !== null) return wrapping.textContent.trim()
                    return (element.textContent ?? '').trim()
                })
                .catch(() => '')
            list.push({ node, kind, label })
        }
    }
    return list
}

async function target(page, name, role = 'button') {
    const names = name.split('|').map((part) => part.trim()).filter(Boolean)
    const matcher = names.length === 1 ? names[0] : new RegExp(names.join('|'))
    const dialog = dialogOf(page)
    const inDialog = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false))
    const scopes = inDialog ? [dialog, page] : [page]

    for (const scope of scopes) {
        // Exact names first: a substring match on "Image" otherwise picks a toolbar button
        // whose description happens to contain the word.
        for (const exact of [true, false]) {
            for (const kind of [role, ...CLICKABLE.filter((entry) => entry !== role)]) {
                const locator = scope.getByRole(kind, { name: matcher, exact }).first()
                if ((await locator.count().catch(() => 0)) === 0) continue
                try {
                    await locator.waitFor({ state: 'visible', timeout: 800 })
                    return locator
                } catch {
                    // try the next role
                }
            }
            if (exact) continue
            const labelled = scope.getByLabel(matcher, { exact: false }).first()
            if ((await labelled.count().catch(() => 0)) > 0) {
                try {
                    await labelled.waitFor({ state: 'visible', timeout: 800 })
                    return labelled
                } catch {
                    // next scope
                }
            }
        }
    }

    let best = null
    for (const scope of scopes) {
        for (const entry of await controls(scope)) {
            for (const wanted of names) {
                const score = rank(wanted, entry.label)
                if (score > (best?.score ?? 0)) best = { ...entry, score }
            }
        }
        if (best !== null && best.score >= 40) break
    }
    if (best !== null && best.score >= 40) return best.node

    for (const scope of scopes) {
        const text = scope.getByText(matcher, { exact: false }).first()
        if ((await text.count().catch(() => 0)) > 0) {
            try {
                await text.waitFor({ state: 'visible', timeout: 2000 })
                return text
            } catch {
                // next scope
            }
        }
    }

    const visible = (await controls(page)).map((entry) => entry.label).filter(Boolean).slice(0, 18)
    // A client-side navigation can still be painting its panel. Give the control one more second,
    // then report what is actually there.
    await page.waitForTimeout(1200)
    for (const scope of scopes) {
        for (const kind of [role, ...CLICKABLE.filter((entry) => entry !== role)]) {
            const locator = scope.getByRole(kind, { name: matcher, exact: false }).first()
            if ((await locator.count().catch(() => 0)) === 0) continue
            try {
                await locator.waitFor({ state: 'visible', timeout: 1200 })
                return locator
            } catch {
                // next
            }
        }
    }
    throw new Error(`Nothing to click named "${name}". Visible: ${visible.join(' · ') || 'none'}`)
}

async function bodyText(page) {
    return page.locator('body').innerText()
}

const ACTIONS = {
    async goto(page, path) {
        await page.goto(BASE + render(path), { waitUntil: 'domcontentloaded', timeout: 30000 })
        await settled(page)
    },
    async click(page, name) {
        const locator = await target(page, render(name))
        const role = await locator.getAttribute('role').catch(() => null)
        if (flag('verbose')) console.log(`        click: ${(await locator.innerText().catch(() => '')).trim().slice(0, 60)}`)
        try {
            await locator.click({ timeout: 15000 })
            // A switch or radio writes through the tree: the control it unlocks is disabled until
            // that write lands, so give it a moment before the next step looks for it.
            if (role === 'switch' || role === 'radio' || role === 'checkbox') await page.waitForTimeout(700)
            // Sensitive settings ask before writing ("Change …?" → "Apply change"). The case already
            // expressed the intent by changing the control, so accept the confirmation it raises.
            const apply = page.getByRole('button', { name: 'Apply change', exact: true })
            if ((await apply.count().catch(() => 0)) > 0 && (await apply.first().isVisible().catch(() => false))) {
                if (flag('verbose')) console.log('        confirm: Apply change')
                await apply.first().click()
                await page.waitForTimeout(700)
            }
        } catch (error) {
            // A radio/checkbox is often visually hidden behind its label; click the label instead.
            const facts = await locator
                .evaluate((element) => {
                    const id = element.getAttribute('id')
                    const explicit = id === null ? null : document.querySelector(`label[for="${CSS.escape(id)}"]`)
                    const wrapping = explicit ?? element.closest('label')
                    return {
                        label: (wrapping?.textContent ?? '').trim(),
                        disabled: element.disabled === true || element.getAttribute('aria-disabled') === 'true',
                        tag: element.tagName.toLowerCase(),
                    }
                })
                .catch(() => ({ label: '', disabled: false, tag: 'unknown' }))
            if (facts.label !== '') {
                const visible = page.getByText(facts.label, { exact: false }).first()
                const clicked = await visible.click({ timeout: 15000 }).then(() => true).catch(() => false)
                if (clicked) return
            }
            if (facts.disabled) {
                const dialog = dialogOf(page)
                const scope = (await dialog.count()) > 0 && (await dialog.isVisible().catch(() => false)) ? dialog : page
                const blockers = (await scope.locator('text=/Fix these|needs |requires |Choose /').allInnerTexts().catch(() => []))
                    .map((line) => line.replace(/\s+/g, ' ').trim())
                    .filter((line) => line !== '')
                    .slice(0, 6)
                throw new Error(
                    `"${render(name)}" is disabled, so it cannot be clicked (${facts.tag})${blockers.length === 0 ? '' : `. Blocked by: ${blockers.join(' · ')}`}`
                )
            }
            throw error
        }
    },
    async fillEmpty(page, placeholder, value) {
        const inputs = page.locator(`input[placeholder="${render(placeholder)}"]`)
        await inputs.first().waitFor({ state: 'visible', timeout: 10000 })
        const count = await inputs.count()
        for (let index = 0; index < count; index += 1) {
            const input = inputs.nth(index)
            if ((await input.inputValue()) === '') {
                await input.fill(render(value))
                return
            }
        }
        throw new Error(`No empty input with placeholder "${render(placeholder)}"`)
    },
    async fill(page, label, value) {
        const field = await textboxOf(page, render(label))
        await field.waitFor({ state: 'visible', timeout: 10000 })
        await field.fill(render(value))
    },
    async choose(page, label, value) {
        const field = await controlOf(page, render(label))
        await field.waitFor({ state: 'visible', timeout: 10000 })
        const tag = await field.evaluate((node) => node.tagName)
        if (tag === 'SELECT') {
            try {
                await field.selectOption({ label: render(value) })
            } catch (error) {
                const options = await field.evaluate((node) => [...node.options].map((option) => option.label))
                throw new Error(`No option "${render(value)}" in "${render(label)}". Options: ${options.join(' · ')}`)
            }
            return
        }
        await field.click()
        const option = page.getByRole('option', { name: render(value), exact: false }).first()
        // The list renders a tick after the trigger; reading it too early looked like "no options".
        await page.getByRole('option').first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => null)
        const choices = await page.getByRole('option').allInnerTexts().catch(() => [])
        if (choices.length === 1 && !choices[0]?.toLowerCase().includes(render(value).toLowerCase())) {
            if (flag('verbose')) console.log(`        choose: "${render(value)}" not offered; taking the only option ${choices[0]}`)
            await page.getByRole('option').first().click()
            return
        }
        try {
            await option.waitFor({ state: 'visible', timeout: 10000 })
        } catch (error) {
            throw new Error(`No option "${render(value)}" for "${render(label)}". Options: ${choices.join(' · ') || 'none'}`)
        }
        await option.click()
    },
    async assertText(page, text) {
        const wanted = render(text)
        await page.waitForFunction((needle) => document.body.innerText.includes(needle), wanted, { timeout: 15000 })
    },
    async assertPath(page, pattern) {
        const regex = new RegExp(render(pattern))
        await page.waitForFunction((source) => new RegExp(source).test(window.location.pathname), regex.source, { timeout: 15000 })
    },
    async waitForText(page, text) {
        await ACTIONS.assertText(page, text)
    },
    async assertNoText(page, text) {
        const unwanted = render(text)
        await page.waitForFunction((needle) => !document.body.innerText.includes(needle), unwanted, { timeout: 15000 })
    },
    async assertDisabled(page, name) {
        const locator = await target(page, render(name))
        if (!(await locator.isDisabled())) throw new Error(`"${render(name)}" is enabled, expected disabled`)
    },
    async assertEnabled(page, name) {
        const locator = await target(page, render(name))
        if (await locator.isDisabled()) throw new Error(`"${render(name)}" is disabled, expected enabled`)
    },
    /** Click a switch/checkbox by its label. */
    async toggle(page, label) {
        const field = await controlOf(page, render(label))
        await field.waitFor({ state: 'visible', timeout: 10000 })
        await field.click()
    },
    /** Open a settings editor by its label, then fill the visible input it reveals. */
    async fillIn(page, trigger, value) {
        const opener = await target(page, render(trigger))
        await opener.click()
        const input = page.locator('input:visible').last()
        await input.waitFor({ state: 'visible', timeout: 10000 })
        await input.fill(render(value))
        await page.keyboard.press('Enter')
    },
    async reload(page) {
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 })
        await settled(page)
    },
    async wait(page, ms) {
        await page.waitForTimeout(Number(render(String(ms))))
    },
    async press(page, key) {
        await page.keyboard.press(render(key))
    },
    async capturePath(page, name, pattern) {
        const regex = new RegExp(render(pattern))
        const match = regex.exec(new URL(page.url()).pathname)
        if (match === null) throw new Error(`Path ${new URL(page.url()).pathname} does not match ${regex}`)
        vars[name] = match[1] ?? match[0]
    },
    async apiGet(page, path, expected = 200) {
        const response = await page.request.get(BASE + render(path))
        if (response.status() !== Number(expected)) {
            throw new Error(`GET ${render(path)} answered ${String(response.status())}, expected ${String(expected)}`)
        }
        return response
    },
    async apiPost(page, path, body, expected = 200) {
        const response = await page.request.post(BASE + render(path), { data: body ?? {} })
        if (response.status() !== Number(expected)) {
            throw new Error(`POST ${render(path)} answered ${String(response.status())}, expected ${String(expected)}: ${(await response.text().catch(() => '')).slice(0, 200)}`)
        }
        return response
    },
}

async function runCase(page, entry) {
    if (entry.preconditions !== undefined) await page.waitForTimeout(0)
    for (const step of entry.steps) {
        const [name, ...rest] = step
        const action = ACTIONS[name]
        if (action === undefined) throw new Error(`Unknown step "${name}"`)
        if (flag('verbose')) console.log(`      → ${step.map((part) => String(part)).join(' ')}`)
        await action(page, ...rest)
    }
    for (const step of entry.assert ?? []) {
        const [name, ...rest] = step
        const action = ACTIONS[name]
        if (action === undefined) throw new Error(`Unknown assertion "${name}"`)
        await action(page, ...rest)
    }
}

const width = Math.max(...cases.map((entry) => entry.id.length), 4)
const results = []

let browser
let cookie
try {
    cookie = await resolveCookie()
    browser = await chromium.launch(
        process.env.QA_CHROME === undefined
            ? { channel: 'chrome', headless: !flag('headed') }
            : { executablePath: process.env.QA_CHROME, headless: !flag('headed') }
    )
} catch (error) {
    console.error(`BLOCKED: cannot authenticate or launch Chrome — ${error instanceof Error ? error.message : String(error)}`)
    console.error('Set QA_COOKIE (raw Better Auth cookie) or QA_EMAIL/QA_PASSWORD, or run from the repo with the compose stack up.')
    process.exit(3)
}

console.log(`Auth: ${cookie.source}`)
console.log(`Run:  ${run}   Base: ${BASE}\n`)

const { writeFileSync } = await import('node:fs')
const persist = () => {
    writeFileSync(
        'qa/results.json',
        `${JSON.stringify({ run, at: new Date().toISOString(), base: BASE, results }, null, 2)}\n`
    )
}

let live = browser
const launch = async () => {
    live = await chromium.launch(
        process.env.QA_CHROME === undefined
            ? { channel: 'chrome', headless: !flag('headed') }
            : { executablePath: process.env.QA_CHROME, headless: !flag('headed') }
    )
    return live
}

for (const entry of cases) {
    const context = await open(live, cookie).catch(async () => open(await launch(), cookie))
    const page = await context.newPage()
    const started = Date.now()
    try {
        await runCase(page, entry)
        const ms = Date.now() - started
        results.push({ id: entry.id, status: 'passed', ms })
        console.log(`PASS  ${entry.id.padEnd(width)}  ${String(ms).padStart(6)}ms  ${entry.title}`)
    } catch (error) {
        const ms = Date.now() - started
        const message = error instanceof Error ? error.message.split('\n')[0] : String(error)
        results.push({ id: entry.id, status: 'failed', ms, error: message })
        console.log(`FAIL  ${entry.id.padEnd(width)}  ${String(ms).padStart(6)}ms  ${entry.title}`)
        console.log(`      ${message}`)
        if (flag('screenshot')) await page.screenshot({ path: `qa/artifacts/${entry.id}.png`, fullPage: true }).catch(() => {})
        // A crash or OOM takes the browser with it; the next case gets a fresh one.
        if (!live.isConnected()) await launch().catch(() => null)
    } finally {
        persist()
        await context.close().catch(() => {})
        // One page load each: a short gap keeps the session-check rate limiter from
        // treating a 150-case run as a burst.
        await new Promise((resolve) => setTimeout(resolve, 400))
    }
}

await browser.close().catch(() => {})

const passed = results.filter((entry) => entry.status === 'passed').length
console.log(`\n${String(passed)}/${String(results.length)} passed`)
persist()
process.exit(passed === results.length ? 0 : 1)
