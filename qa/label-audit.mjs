/**
 * Cross-check every label the QA cases use against the dashboard source. A label that appears
 * nowhere in the UI is a test-fixture bug, not a platform finding: fix the case, do not weaken it.
 *
 *   node qa/label-audit.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const caseFiles = ['qa/cases.mjs', ...readdirSync('qa/cases').map((name) => `qa/cases/${name}`)]

const source = []
const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
        const path = join(dir, entry)
        if (statSync(path).isDirectory()) walk(path)
        else if (path.endsWith('.tsx') || path.endsWith('.ts')) source.push(readFileSync(path, 'utf8'))
    }
}
walk('apps/dashboard/src')
const haystack = source.join('\n').toLowerCase()

const verbs = new Set(['click', 'fill', 'choose', 'assertText', 'assertNoText', 'fillEmpty', 'fillIn', 'toggle', 'assertDisabled', 'assertEnabled'])
const misses = new Map()

for (const file of caseFiles) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(/\['(\w+)',\s*'([^']{3,})'/g)) {
        const [, verb, label] = match
        if (!verbs.has(verb)) continue
        if (label.includes('{{')) continue
        const needle = label.split('|')[0].trim().toLowerCase()
        if (needle.length < 3) continue
        if (!haystack.includes(needle)) {
            const key = `${verb} ${label}`
            misses.set(key, (misses.get(key) ?? 0) + 1)
        }
    }
}

const sorted = [...misses.entries()].sort((a, b) => b[1] - a[1])
console.log(`${String(sorted.length)} labels never appear in the dashboard source\n`)
for (const [label, count] of sorted) console.log(`${String(count).padStart(3)}  ${label}`)
