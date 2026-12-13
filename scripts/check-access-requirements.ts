#!/usr/bin/env bun
/**
 * Every served procedure must declare exactly one access middleware.
 *
 * ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
 * The access gate is default-deny (`docs/architecture/access-requirements.md`): a controller writes
 * `.use(accessRequired(…))`, `.use(accessSelf(…))`, `.use(accessPublic(…))`, `.use(accessDelegated(…))` or
 * `.use(accessDeferred(…))` on every `procedure(...)`. Nothing in the type system can force the declaration on a
 * procedure that is built without one — a `procedure(x).effect(…)` with no `.use()` compiles and runs. The runtime audit
 * in `@deployer/nest-effect` catches it at boot, in the app that owns it; this check catches it in CI, before the app
 * that would boot with an open route exists.
 *
 * It reads the controller SOURCES (`apps/api/**\/src/**\/*controller.ts`) with a dependency-free parser
 * (`inspectControllerSources`): no Nest module, no database, no constructed controller. A method counts only when it is
 * decorated with `@Implement(...)` AND its body calls `procedure(...)`; a helper, a router factory or a plain method is
 * not a route and is ignored. `anyOf(...)` is ONE declaration, however many alternatives it lists.
 *
 * ── THE LEGACY LIST IS A RATCHET ────────────────────────────────────────────
 * `LEGACY_UNDECLARED` is the controllers that still serve procedures without a declaration. It is visible debt, not
 * permission: every entry is printed on a passing run, and an entry whose controller is now fully declared is a STALE
 * LEDGER failure, so the list can only shrink. `--strict` ignores the ledger entirely and fails on every finding.
 *
 * Usage:
 *   bun --bun scripts/check-access-requirements.ts            # fail on a finding outside LEGACY_UNDECLARED, and on a stale entry
 *   bun --bun scripts/check-access-requirements.ts --strict   # fail on EVERY missing/ambiguous finding, ledger ignored
 *   bun --bun scripts/check-access-requirements.ts --json     # machine-readable findings (same exit code)
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import {
    inspectControllerSources,
    type ControllerAudit,
    type ControllerFinding,
} from '../packages/nest/effect/src/access/controller-source-audit'

const ROOT = resolve(import.meta.dir, '..')
const SKIP_DIRS = new Set([
    'node_modules',
    'dist',
    '.turbo',
    '.next',
    'coverage',
])
const TEST_FILE = /\.(?:spec|test)\.ts$/

/**
 * Controllers that serve procedures without an access declaration, at the time this check was written.
 *
 * Every entry is debt with a reason. Removing the reason means removing the entry in the same change: an entry that is
 * fully declared now fails the check as stale. Do not add to this map — declare the access instead.
 *
 * This is the `AUTHZ-012` tail: the BFF, fleet, runtime and orchestrator edges that were still `requireAuth()`-only (or
 * anonymous by design) when the check landed.
 */
export const LEGACY_UNDECLARED: Readonly<Record<string, string>> = {
    'apps/api/tier/bff/src/modules/identity-sso/controllers/identity-sso.controller.ts':
        'delegates every administration call to svc-identity, which re-checks settings:read/manage on the leg it receives; the BFF leg itself declares nothing yet',
    'apps/api/tier/fleet/src/modules/enrollment/enrollment.controller.ts':
        'anonymous by design: the caller is a node that is not in the fleet yet, and its join token is the authorization the service verifies',
    'apps/api/tier/orchestrator/src/modules/orchestrator/orchestrator.controller.ts':
        'internal control-plane surface driven by the CLI and system actors; it predates the access middleware and declares nothing yet',
    'apps/api/tier/orchestrator/src/modules/setup-engine/controllers/setup-session.controller.ts':
        'setup engine: runs before an account exists, the setup session id is the credential',
    'apps/api/tier/orchestrator/src/modules/setup-wizard/wizard.controller.ts':
        'setup wizard (the setup app\u2019s surface): pre-account bootstrap, no account to authorize against',
    'apps/api/tier/orchestrator/src/modules/upgrade/upgrade.controller.ts':
        'CLI-driven upgrade: the CLI verifies the release before it calls, and no account is guaranteed mid-upgrade',
    'apps/api/tier/runtime/src/modules/build-servers/build-servers.controller.ts':
        'runtime build-daemon settings: the write paths use requireAuth + requirePlatformRole, but the controller declares no access middleware',
    'apps/api/tier/runtime/src/modules/deployment/controllers/preview-gateway.controller.ts':
        'the public preview gateway: a browser on a preview host has no session, and the wake token authorizes; it needs accessPublic(reason), not a permission',
    'apps/api/tier/runtime/src/modules/runners/controllers/kubernetes-clusters.controller.ts':
        'the runtime Kubernetes cluster registry: contract binding only, no declaration yet',
}

type ControllerSource = { path: string; text: string }

function walk(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) walk(path, out)
        else if (
            entry.isFile() &&
            entry.name.endsWith('controller.ts') &&
            !TEST_FILE.test(entry.name) &&
            path.includes(`${sep}src${sep}`)
        ) {
            out.push(path)
        }
    }
    return out
}

function sourcesOf(root: string = ROOT): ControllerSource[] {
    const base = join(root, 'apps/api')
    return walk(base)
        .sort()
        .map((path) => ({
            path: relative(root, path).split(sep).join('/'),
            text: readFileSync(path, 'utf8'),
        }))
}

type Verdict = {
    readonly ok: boolean
    readonly controllers: number
    readonly findings: readonly ControllerFinding[]
    readonly violations: readonly ControllerFinding[]
    readonly legacy: readonly ControllerFinding[]
    readonly ambiguous: readonly ControllerFinding[]
    readonly stale: readonly string[]
}

/** Findings the ledger does not cover. `--strict` treats the ledger as empty, so every finding is a violation. */
export function verdictOf(
    audit: ControllerAudit,
    sources: readonly ControllerSource[],
    options: {
        readonly strict?: boolean
        readonly ledger?: Readonly<Record<string, string>>
    } = {}
): Verdict {
    const ledger =
        options.strict === true ? {} : (options.ledger ?? LEGACY_UNDECLARED)
    const problems = audit.findings.filter(
        (finding) => finding.status !== 'declared'
    )
    const legacy = problems.filter((finding) => finding.file in ledger)
    const violations = problems.filter((finding) => !(finding.file in ledger))
    const declaredFiles = new Set(problems.map((finding) => finding.file))
    const stale = Object.keys(ledger).filter((file) => !declaredFiles.has(file))
    return {
        ok: violations.length === 0 && stale.length === 0,
        controllers: sources.length,
        findings: audit.findings,
        violations,
        legacy,
        ambiguous: audit.ambiguous,
        stale,
    }
}

const label = (finding: ControllerFinding): string =>
    `${finding.file}:${String(finding.line)}  ${finding.method}() @${finding.contract}`

function report(
    verdict: Verdict,
    sources: readonly ControllerSource[]
): number {
    const declared =
        verdict.findings.length -
        verdict.violations.length -
        verdict.legacy.length
    const lines = [
        `access requirements: ${String(sources.length)} controllers, ${String(verdict.findings.length)} served procedures — ` +
            `${String(declared)} declared, ${String(verdict.ambiguous.length)} ambiguous, ` +
            `${String(verdict.violations.length + verdict.legacy.length)} missing`,
    ]

    if (verdict.violations.length > 0) {
        lines.push(
            '',
            `MISSING OR AMBIGUOUS (${String(verdict.violations.length)}) — not in LEGACY_UNDECLARED:`
        )
        for (const finding of verdict.violations) {
            lines.push(
                `  ${label(finding)}  [${finding.status}${
                    finding.declarations.length === 0
                        ? ''
                        : `: ${finding.declarations.join(', ')}`
                }]`
            )
        }
        lines.push(
            '  Fix: declare EXACTLY ONE of accessRequired / accessPublic / accessDelegated / accessSelf / accessDeferred'
        )
    }

    if (verdict.stale.length > 0) {
        lines.push(
            '',
            `STALE LEDGER (${String(verdict.stale.length)}) — declared now, remove the entry:`
        )
        for (const file of verdict.stale) {
            lines.push(`  ${file}  (${LEGACY_UNDECLARED[file] ?? 'no reason'})`)
        }
    }

    if (verdict.legacy.length > 0) {
        const files = [
            ...new Set(verdict.legacy.map((finding) => finding.file)),
        ]
        lines.push(
            '',
            `LEGACY (${String(files.length)} controllers, ${String(verdict.legacy.length)} procedures) — declared debt, not a pass:`
        )
        for (const file of files) {
            lines.push(`  ${file}  (${LEGACY_UNDECLARED[file] ?? 'no reason'})`)
            for (const finding of verdict.legacy.filter(
                (entry) => entry.file === file
            )) {
                lines.push(`    ${finding.method}() @${finding.contract}`)
            }
        }
    }

    if (verdict.ok) {
        lines.push(
            '',
            `OK: every served procedure declares exactly one access middleware (${String(verdict.legacy.length)} legacy procedure(s) in ${String(Object.keys(LEGACY_UNDECLARED).length)} controller(s) excepted).`
        )
    } else {
        lines.push(
            '',
            'FAIL: the access gate is default-deny; an undeclared procedure is an open route.'
        )
    }
    console.log(lines.join('\n'))
    return verdict.ok ? 0 : 1
}

function main(argv: readonly string[]): number {
    const flags = new Set(argv)
    const unknown = [...flags].filter(
        (flag) => flag !== '--strict' && flag !== '--json'
    )
    if (unknown.length > 0) {
        console.error(`unknown argument(s): ${unknown.join(', ')}`)
        console.error(
            'usage: bun scripts/check-access-requirements.ts [--strict] [--json]'
        )
        return 2
    }

    const sources = sourcesOf()
    if (sources.length === 0) {
        // A walk that finds nothing is a broken walk, not a clean tree: the parser or the paths moved.
        console.error(
            'access requirements: no controller sources found — the walk is broken, not the tree.'
        )
        return 1
    }
    const audit = inspectControllerSources(sources)
    if (audit.findings.length < 100) {
        console.error(
            `access requirements: only ${String(audit.findings.length)} served procedures found in ${String(sources.length)} controllers — the parser is broken, not the tree.`
        )
        return 1
    }

    const verdict = verdictOf(audit, sources, { strict: flags.has('--strict') })
    if (flags.has('--json')) {
        console.log(
            JSON.stringify(
                {
                    ok: verdict.ok,
                    controllers: verdict.controllers,
                    findings: verdict.findings,
                    violations: verdict.violations.map(label),
                    legacy: verdict.legacy.map(label),
                    ambiguous: verdict.ambiguous.map(label),
                    stale: verdict.stale,
                },
                null,
                2
            )
        )
        return verdict.ok ? 0 : 1
    }
    return report(verdict, sources)
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
