import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, type Page } from '@playwright/test'

/**
 * Axe-core wiring for the dashboard e2e suite.
 *
 * `@axe-core/playwright` is not installed. `axe-core` is already in the lockfile as the
 * transitive dependency of `eslint-plugin-jsx-a11y`; Bun's isolated linker keeps it under
 * `node_modules/.bun/axe-core@*`, where workspace code cannot `import 'axe-core'`. This
 * helper reads the installed copy and injects it into the page, and prefers normal package
 * resolution once `axe-core` is a direct devDependency.
 */

const REPO_ROOT = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)

/** WCAG 2.0, 2.1 and 2.2 A/AA rules; best-practice advisories are out of scope here. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

export type AxeImpact = 'minor' | 'moderate' | 'serious' | 'critical' | null

export interface AxeNodeResult {
    readonly target: readonly unknown[]
    readonly html: string
    readonly failureSummary?: string | undefined
}

export interface AxeViolation {
    readonly id: string
    readonly impact: AxeImpact | undefined
    readonly help: string
    readonly helpUrl: string
    readonly nodes: readonly AxeNodeResult[]
}

interface AxeResults {
    readonly violations: readonly AxeViolation[]
}

interface AxeWindow extends Window {
    axe?: {
        run(
            context: Element | Document,
            options: {
                runOnly: { type: 'tag'; values: readonly string[] }
                resultTypes: readonly string[]
            }
        ): Promise<AxeResults>
    }
}

let cachedSource: string | undefined

function axeSource(): string {
    if (cachedSource !== undefined) return cachedSource
    const require = createRequire(import.meta.url)
    try {
        cachedSource = readFileSync(
            require.resolve('axe-core/axe.min.js'),
            'utf8'
        )
        return cachedSource
    } catch {
        // Not a direct dependency: fall through to the Bun isolated store.
    }
    const candidates = [join(REPO_ROOT, 'node_modules/axe-core/axe.min.js')]
    const store = join(REPO_ROOT, 'node_modules/.bun')
    if (existsSync(store)) {
        for (const entry of readdirSync(store)) {
            if (entry.startsWith('axe-core@')) {
                candidates.push(
                    join(store, entry, 'node_modules/axe-core/axe.min.js')
                )
            }
        }
    }
    const found = candidates.find((path) => existsSync(path))
    if (found === undefined) {
        throw new Error(
            'axe-core is not installed. Add `"axe-core": "4.14.1"` to packages/e2e-dashboard/package.json devDependencies and run `bun install`.'
        )
    }
    cachedSource = readFileSync(found, 'utf8')
    return cachedSource
}

async function ensureAxe(page: Page): Promise<void> {
    const present = await page.evaluate(
        () => typeof (window as AxeWindow).axe !== 'undefined'
    )
    if (!present) await page.addScriptTag({ content: axeSource() })
}

/**
 * Run axe-core (WCAG A/AA tags) against the whole document or one element matching
 * `selector`. The page must already be settled; callers wait for the route or dialog.
 */
export async function runAxe(
    page: Page,
    selector?: string
): Promise<readonly AxeViolation[]> {
    await ensureAxe(page)
    const results = await page.evaluate(
        async ({ selector, tags }) => {
            const axe = (window as AxeWindow).axe
            if (axe === undefined) throw new Error('axe-core did not load')
            const context =
                selector === undefined
                    ? document
                    : document.querySelector(selector)
            if (context === null) {
                throw new Error(`axe context not found: ${selector ?? ''}`)
            }
            return axe.run(context, {
                runOnly: { type: 'tag', values: tags },
                resultTypes: ['violations'],
            })
        },
        { selector, tags: WCAG_TAGS }
    )
    return results.violations
}

function blockingViolations(
    violations: readonly AxeViolation[]
): readonly AxeViolation[] {
    return violations.filter(
        (violation) =>
            violation.impact === 'serious' || violation.impact === 'critical'
    )
}

function formatViolations(violations: readonly AxeViolation[]): string {
    return violations
        .map(
            (violation) =>
                `${violation.id} (${violation.impact ?? 'unknown'}): ${violation.help} — ${violation.nodes
                    .map((node) => JSON.stringify(node.target))
                    .join(', ')}`
        )
        .join('\n')
}

/**
 * Assert there are zero serious or critical axe violations. Moderate/minor findings are
 * not gated; the baseline for this suite is zero serious/critical on every covered state.
 */
export async function expectNoSeriousViolations(
    page: Page,
    selector?: string
): Promise<void> {
    const violations = await runAxe(page, selector)
    const blocking = blockingViolations(violations)
    expect(blocking, formatViolations(blocking)).toEqual([])
}
