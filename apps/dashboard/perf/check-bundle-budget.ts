/**
 * CI gate: the dashboard's client JS must stay inside `perf/budgets.json`.
 *
 * Usage: bun apps/dashboard/perf/check-bundle-budget.ts [--json]
 *
 * Run after `bun --cwd apps/dashboard run build`. It is intentionally a direct script
 * rather than a turbo task so it only runs in the opt-in dashboard job.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
    evaluateBudgets,
    formatKiB,
    measureRoute,
    routesByUrl,
    type BudgetFile,
} from './bundle-budget'

const HERE = import.meta.dir
const BUILD_DIR = resolve(HERE, '../.next')
const BUDGET_FILE = resolve(HERE, 'budgets.json')
const JSON_OUTPUT = process.argv.includes('--json')

function readBudgets(): BudgetFile {
    return JSON.parse(readFileSync(BUDGET_FILE, 'utf8')) as BudgetFile
}

function main(): number {
    let budgets: BudgetFile
    try {
        budgets = readBudgets()
    } catch (error) {
        console.error(`Bundle budget: cannot read ${BUDGET_FILE}`)
        console.error(error instanceof Error ? error.message : String(error))
        return 2
    }

    let mapping: Map<string, string>
    try {
        mapping = routesByUrl(BUILD_DIR)
    } catch (error) {
        console.error(
            `Bundle budget: no dashboard build in ${BUILD_DIR}. Run \`bun --cwd apps/dashboard run build\` first.`
        )
        console.error(error instanceof Error ? error.message : String(error))
        return 2
    }

    const cache = new Map<string, number>()
    const sizes = []
    for (const route of Object.keys(budgets.routes)) {
        const appPathKey = mapping.get(route)
        if (appPathKey === undefined) {
            console.error(
                `Bundle budget: route ${route} is not in the build's app-path manifest`
            )
            return 2
        }
        try {
            sizes.push(measureRoute(BUILD_DIR, route, appPathKey, { cache }))
        } catch (error) {
            console.error(
                error instanceof Error ? error.message : String(error)
            )
            return 2
        }
    }

    const rows = evaluateBudgets(sizes, budgets.routes)
    if (JSON_OUTPUT) {
        console.log(JSON.stringify({ rows }, null, 2))
    } else {
        console.log('Dashboard client JS (gzipped, per route)')
        for (const row of rows) {
            const mark = row.overBudget ? 'FAIL' : ' ok '
            const delta = row.overBudget
                ? `over by ${formatKiB(-row.headroomBytes)}`
                : `${formatKiB(row.headroomBytes)} spare`
            console.log(
                `  ${mark} ${row.route.padEnd(22)} ${formatKiB(row.gzippedBytes).padStart(10)} / ${formatKiB(row.budgetBytes).padStart(10)}  (${String(row.chunks)} chunks, ${delta})`
            )
        }
    }

    const over = rows.filter((row) => row.overBudget)
    if (over.length > 0) {
        console.error(
            `\nBundle budget exceeded on ${String(over.length)} route(s): ${over
                .map((row) => row.route)
                .join(', ')}`
        )
        return 1
    }
    return 0
}

process.exit(main())
