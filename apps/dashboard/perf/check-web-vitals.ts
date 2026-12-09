/**
 * CI gate: the Playwright perf spec writes the vitals it observed to a JSON artifact;
 * this script checks the worst sample per route against `perf/budgets.json`.
 *
 * Usage: bun apps/dashboard/perf/check-web-vitals.ts [--input <file>] [--json]
 *
 * The default input is `apps/dashboard/test-results/web-vitals.json`, the path the
 * Playwright config writes when it runs from this workspace.
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    checkVitalBudgets,
    summarizeVitals,
    type WebVitalBudgets,
    type WebVitalSample,
} from './web-vitals'

interface BudgetFile {
    vitals: WebVitalBudgets
}

const DEFAULT_INPUT = resolve(
    import.meta.dir,
    '../test-results/web-vitals.json'
)
const BUDGET_FILE = resolve(import.meta.dir, 'budgets.json')

function option(name: string): string | undefined {
    const index = process.argv.indexOf(name)
    return index === -1 ? undefined : process.argv[index + 1]
}

function readSamples(path: string): WebVitalSample[] {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as
        WebVitalSample[] | { samples?: WebVitalSample[] }
    const samples = Array.isArray(parsed) ? parsed : (parsed.samples ?? [])
    if (!Array.isArray(samples)) {
        throw new Error('expected an array of web-vital samples')
    }
    return samples
}

function main(): number {
    const input = option('--input') ?? DEFAULT_INPUT
    if (!existsSync(input)) {
        console.error(
            `Web vitals: no sample file at ${input}. The dashboard e2e perf spec must run first.`
        )
        return 2
    }
    let samples: WebVitalSample[]
    let budgets: BudgetFile
    try {
        samples = readSamples(input)
        budgets = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as BudgetFile
    } catch (error) {
        console.error(error instanceof Error ? error.message : String(error))
        return 2
    }

    const summary = summarizeVitals(samples)
    const violations = checkVitalBudgets(samples, budgets.vitals)
    if (process.argv.includes('--json')) {
        console.log(JSON.stringify({ summary, violations }, null, 2))
    } else {
        console.log('Dashboard web vitals (worst sample per route)')
        for (const row of summary) {
            const mark = row.value > budgets.vitals[row.name] ? 'FAIL' : ' ok '
            console.log(
                `  ${mark} ${row.path.padEnd(22)} ${row.name.padEnd(5)} ${String(row.value).padStart(9)}  budget ${String(budgets.vitals[row.name])}  ${row.rating}`
            )
        }
    }

    if (violations.length > 0) {
        console.error(
            `\nWeb-vital budget exceeded: ${violations
                .map(
                    (violation) =>
                        `${violation.path} ${violation.name}=${String(violation.value)} > ${String(violation.budget)}`
                )
                .join(', ')}`
        )
        return 1
    }
    return 0
}

process.exit(main())
