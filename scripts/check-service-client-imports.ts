/**
 * Service-client boundary guard.
 *
 * Production code under `apps/api` must reach peer services through the shared
 * `ServiceClient` / `ServiceClientRegistry` seam instead of constructing oRPC transports
 * or local duplicate registries. This guard fails on:
 *
 *   - direct oRPC/transport usage: `createORPCClient`, `RPCLink`, `OpenAPILink`,
 *     `createMeshClient`, `new ServiceClientRegistry`;
 *   - deleted legacy service-client shapes (`ServiceClientShape`, `effectClientFor`,
 *     `systemActorEffectClientFor`, `claimEffectClientFor`, `effectClientForWithHeaders`);
 *   - local duplicate client/registry classes (`ServiceClientRegistry`, `ServiceClients`,
 *     `ServiceClientModule`, or `extends PackageRegistry`) outside the canonical shared
 *     service-client module.
 *
 * Test/e2e/testing paths are excluded (the guard is about production code). The few
 * intentional transport-level sites are allowlisted below by exact repo-relative path
 * and rule, each with its reason. Raw edge HTTP files
 * (`apps/api/tier/bff/src/clients/webhook-proxy.edge.ts`, `preview-wake.edge.ts`) and
 * `apps/api/shared/src/core/modules/setup/services/remote-initialization/remote-initialization.service.ts`
 * were inspected: they use raw fetch/serviceLink only, with no banned oRPC/registry
 * construction, so they intentionally have no dead allowlist entries.
 *
 * Usage: `bun scripts/check-service-client-imports.ts [rootDir]`
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

export const CANONICAL_SHARED_SERVICE_CLIENT =
    'apps/api/shared/src/server/service-client/service-client.ts'

export type RuleId =
    | 'direct-orpc-client'
    | 'direct-openapi-link'
    | 'direct-mesh-client'
    | 'direct-service-client-registry'
    | 'legacy-service-client-shape'
    | 'duplicate-service-client-class'

export type Violation = {
    readonly file: string
    readonly rule: RuleId
    readonly line: number
    readonly match: string
}

type AllowlistEntry = {
    readonly file: string
    readonly rule: RuleId
    readonly reason: string
}

/**
 * Exact intentional exceptions. Keep this list minimal: a new entry needs a concrete
 * reason tied to a transport/configuration boundary that the canonical seam cannot own.
 */
const ALLOWLIST: readonly AllowlistEntry[] = [
    {
        file: CANONICAL_SHARED_SERVICE_CLIENT,
        rule: 'direct-service-client-registry',
        reason: 'canonical shared service-client module factory constructs the default shared registry',
    },
    {
        file: 'apps/api/tier/bff/src/modules/backups/backups.module.ts',
        rule: 'direct-service-client-registry',
        reason: 'per-module timeout override on the canonical shared ServiceClientRegistry',
    },
    {
        file: 'apps/api/tier/bff/src/modules/fleet/fleet.module.ts',
        rule: 'direct-service-client-registry',
        reason: 'per-module timeout override on the canonical shared ServiceClientRegistry',
    },
    {
        file: 'apps/api/tier/bff/src/modules/secrets-providers/secrets-providers.module.ts',
        rule: 'direct-service-client-registry',
        reason: 'per-module timeout override on the canonical shared ServiceClientRegistry',
    },
    {
        file: 'apps/api/tier/bff/src/modules/upgrade/upgrade.module.ts',
        rule: 'direct-service-client-registry',
        reason: 'per-module timeout override on the canonical shared ServiceClientRegistry',
    },
    {
        file: 'apps/api/shared/src/core/modules/auth/orpc/session-resolver/session-resolver.ts',
        rule: 'direct-orpc-client',
        reason: 'mesh/auth transport layer builds its contract link directly',
    },
    {
        file: 'apps/api/shared/src/core/modules/auth/orpc/session-resolver/session-resolver.ts',
        rule: 'direct-openapi-link',
        reason: 'mesh/auth transport layer builds the fallback direct OpenAPI link',
    },
    {
        file: 'apps/api/shared/src/server/worker/worker-task-client.ts',
        rule: 'direct-orpc-client',
        reason: "worker task client reaches the BFF's internal worker-task endpoint through BFF_INTERNAL_URL; the BFF is not an ApiServiceName in the shared mesh registry",
    },
    {
        file: 'apps/api/shared/src/server/worker/worker-task-client.ts',
        rule: 'direct-openapi-link',
        reason: "worker task client reaches the BFF's internal worker-task endpoint through BFF_INTERNAL_URL; the BFF is not an ApiServiceName in the shared mesh registry",
    },
    {
        file: 'apps/api/shared/src/core/modules/mesh/initialization/services/mesh-initialization.service.ts',
        rule: 'direct-orpc-client',
        reason: 'mesh initialization transport layer builds its contract link directly',
    },
    {
        file: 'apps/api/shared/src/core/modules/mesh/initialization/services/mesh-initialization.service.ts',
        rule: 'direct-openapi-link',
        reason: 'mesh initialization transport layer builds the fallback direct OpenAPI link',
    },
    {
        file: 'apps/api/shared/src/core/modules/mesh/services/node-record.client.ts',
        rule: 'direct-mesh-client',
        reason: 'mesh node-record client builds the typed mesh client for node records',
    },
    {
        file: 'apps/api/tier/node-agent/src/boot/boot-agent.ts',
        rule: 'direct-mesh-client',
        reason: 'node-agent boot harness creates mesh clients for the local agent doors',
    },
    {
        file: 'apps/api/tier/node-agent/src/modules/runtime/services/runtime-gateway.service.ts',
        rule: 'direct-service-client-registry',
        reason: 'node-agent runtime gateway owns its local-agent registry (deprecated bind pending migration)',
    },
]

const ALLOWED = new Map(
    ALLOWLIST.map((entry) => [`${entry.file}\0${entry.rule}`, entry.reason])
)

type Rule = {
    readonly id: RuleId
    readonly pattern: RegExp
}

const RULES: readonly Rule[] = [
    {
        id: 'direct-orpc-client',
        pattern: /\b(?:createORPCClient|RPCLink)\b/g,
    },
    {
        id: 'direct-openapi-link',
        pattern: /\bOpenAPILink\b/g,
    },
    {
        id: 'direct-mesh-client',
        pattern: /\bcreateMeshClient\b/g,
    },
    {
        id: 'direct-service-client-registry',
        pattern: /\bnew\s+ServiceClientRegistry\b/g,
    },
    {
        id: 'legacy-service-client-shape',
        pattern:
            /\b(?:ServiceClientShape|systemActorEffectClientFor|claimEffectClientFor|effectClientForWithHeaders|effectClientFor)\b/g,
    },
    {
        id: 'duplicate-service-client-class',
        pattern:
            /\bclass\s+(?:ServiceClientRegistry|ServiceClients|ServiceClientModule)\b|\bextends\s+PackageRegistry\b/g,
    },
]

const SKIP_DIRS = new Set(['node_modules', 'dist', '.turbo', '.next', '.git'])
const EXCLUDED_SEGMENTS = [
    '/e2e/',
    '/testing/',
    '/tests/',
    '/__tests__/',
    '/e2e-harness/',
]
const EXCLUDED_FILE = /(?:\.spec|\.test|\.e2e-spec|\.d)\.ts$/

const normalizePath = (file: string): string =>
    file.replace(/\\/g, '/').replace(/^\.\//, '')

const normalizeRootPath = (rootDir: string, file: string): string =>
    normalizePath(relative(rootDir, file).split(sep).join('/'))

/**
 * Replace comment characters with spaces while preserving offsets and newlines, so line
 * numbers stay exact and mentions in doc comments do not trip the guard.
 */
function blankComments(source: string): string {
    let out = ''
    let quote: string | null = null
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i] ?? ''
        const next = source[i + 1] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\' && i + 1 < source.length) {
                out += next
                i += 1
            } else if (char === quote) {
                quote = null
            }
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            out += char
            continue
        }
        if (char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                out += ' '
                i += 1
            }
            out += '\n'
            continue
        }
        if (char === '/' && next === '*') {
            out += '  '
            i += 2
            while (
                i < source.length &&
                !(source[i] === '*' && source[i + 1] === '/')
            ) {
                out += source[i] === '\n' ? '\n' : ' '
                i += 1
            }
            out += '  '
            i += 1
            continue
        }
        out += char
    }
    return out
}

const lineAt = (source: string, index: number): number =>
    source.slice(0, index).split('\n').length

/**
 * Check one source file. `file` is the repo-relative path (normalized to `/`).
 * Returns only non-allowlisted violations.
 */
export function checkSource(file: string, source: string): Violation[] {
    const normalized = normalizePath(file)
    const code = blankComments(source)
    const violations: Violation[] = []
    const seen = new Set<string>()

    for (const rule of RULES) {
        if (
            rule.id === 'duplicate-service-client-class' &&
            normalized === CANONICAL_SHARED_SERVICE_CLIENT
        ) {
            continue
        }
        rule.pattern.lastIndex = 0
        for (const match of code.matchAll(rule.pattern)) {
            const token = match[0]
            const index = match.index ?? 0
            const line = lineAt(code, index)
            const key = `${rule.id}\0${String(line)}\0${token}`
            if (seen.has(key)) continue
            seen.add(key)
            if (ALLOWED.has(`${normalized}\0${rule.id}`)) continue
            violations.push({
                file: normalized,
                rule: rule.id,
                line,
                match: token,
            })
        }
    }
    return violations
}

function walkTs(dir: string, out: string[] = []): string[] {
    if (!existsSync(dir)) return out
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (SKIP_DIRS.has(entry.name)) continue
        const path = resolve(dir, entry.name)
        if (entry.isDirectory()) {
            walkTs(path, out)
        } else if (
            entry.isFile() &&
            path.endsWith('.ts') &&
            !EXCLUDED_FILE.test(path)
        ) {
            out.push(path)
        }
    }
    return out
}

const isExcludedSource = (repoRelative: string): boolean =>
    EXCLUDED_SEGMENTS.some((segment) => `/${repoRelative}`.includes(segment))

/**
 * Scan all production `.ts` files under `<rootDir>/apps/api`.
 */
export function findServiceClientImportViolations(
    rootDir: string = REPO_ROOT
): Violation[] {
    const root = resolve(rootDir)
    const apiDir = resolve(root, 'apps/api')
    const violations: Violation[] = []
    for (const absolute of walkTs(apiDir).sort()) {
        const file = normalizeRootPath(root, absolute)
        if (isExcludedSource(file)) continue
        violations.push(...checkSource(file, readFileSync(absolute, 'utf8')))
    }
    return violations
}

function main(): void {
    const rootArg = process.argv[2]
    const root =
        rootArg === undefined ? REPO_ROOT : resolve(process.cwd(), rootArg)
    const violations = findServiceClientImportViolations(root)

    if (violations.length === 0) {
        console.log(
            'PASS: no direct transport/service-client construction, legacy shapes, or duplicate local client classes outside the allowlist'
        )
        return
    }

    console.error(
        `FAIL: ${String(violations.length)} service-client boundary violation(s):`
    )
    for (const violation of violations) {
        console.error(
            `  ${violation.file}:${String(violation.line)} [${violation.rule}] ${violation.match}`
        )
    }
    console.error(
        '\nUse the canonical shared ServiceClient/ServiceClientRegistry seam; do not construct oRPC/transport clients or local duplicate registries.'
    )
    process.exit(1)
}

if (import.meta.main) main()
