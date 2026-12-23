#!/usr/bin/env bun
/**
 * Contract-surface spec coverage guard for the J-wave contract additions.
 *
 * Each service contract-surface spec composes a local `oc.router({...})` of
 * per-domain contract objects and compares served routes with contracted routes.
 * If a contract is added to the package root router but omitted from the spec's
 * local router, the walk silently misses it. This guard parses both routers and
 * fails when a root router value is absent from the spec composition. It also
 * checks that each spec still walks both sides and that the BFF surface evidence
 * remains present.
 *
 * Usage: bun --bun scripts/check-contract-surface-coverage.ts
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type ContractSurfaceViolationCode =
    | 'MISSING_FILE'
    | 'INVALID_CONTRACT_ROUTER'
    | 'MISSING_CONTRACT_VALUE'
    | 'MISSING_SURFACE_EVIDENCE'
    | 'MISSING_BFF_EVIDENCE'

export interface ContractSurfaceViolation {
    readonly code: ContractSurfaceViolationCode
    readonly file: string
    readonly message: string
}

export interface ContractSurfacePair {
    readonly contractFile: string
    readonly rootMarker: string
    readonly specFile: string
    readonly specMarker?: string
}

export interface ContractSurfaceCoverageInput {
    readonly pairs: readonly ContractSurfacePair[]
    readonly sources: Readonly<Record<string, string>>
}

export const BFF_HTTP_SURFACE_SPEC =
    'apps/api/tier/bff/src/orpc/http-surface.spec.ts'
export const BFF_APP_CONTRACT = 'apps/api/tier/bff/src/orpc/app-contract.ts'

const DEFAULT_SPEC_MARKER = 'const contract = oc.router'

export const CONTRACT_SURFACE_PAIRS: readonly ContractSurfacePair[] = [
    {
        contractFile: 'packages/contracts/runtime/index.ts',
        rootMarker: 'export const runtimeContract',
        specFile: 'apps/api/tier/runtime/src/contract-surface.spec.ts',
    },
    {
        contractFile: 'packages/contracts/fleet/index.ts',
        rootMarker: 'export const fleetServiceContract',
        specFile: 'apps/api/tier/fleet/src/contract-surface.spec.ts',
    },
    {
        contractFile: 'packages/contracts/project/index.ts',
        rootMarker: 'export const projectServiceContract',
        specFile: 'apps/api/tier/project/src/contract-surface.spec.ts',
    },
]

/** Replace comments with spaces while preserving newlines and string literals. */
function blankComments(source: string): string {
    let out = ''
    let quote: string | null = null
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i] ?? ''
        const next = source[i + 1] ?? ''
        if (quote !== null) {
            out += char
            if (char === '\\') {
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

function findClosingBrace(source: string, openIndex: number): number {
    let depth = 0
    let quote: string | null = null
    for (let i = openIndex; i < source.length; i += 1) {
        const char = source[i]
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            continue
        }
        if (char === '{') depth += 1
        else if (char === '}') {
            depth -= 1
            if (depth === 0) return i
        }
    }
    return -1
}

function splitTopLevelEntries(body: string): string[] {
    const entries: string[] = []
    let start = 0
    let depth = 0
    let quote: string | null = null
    for (let i = 0; i < body.length; i += 1) {
        const char = body[i]
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            continue
        }
        if (char === '{' || char === '[' || char === '(') depth += 1
        else if (char === '}' || char === ']' || char === ')') depth -= 1
        else if (char === ',' && depth === 0) {
            entries.push(body.slice(start, i))
            start = i + 1
        }
    }
    entries.push(body.slice(start))
    return entries
}

function valueOfEntry(entry: string): string | undefined {
    const trimmed = entry.trim()
    if (trimmed.length === 0) return undefined
    let depth = 0
    let quote: string | null = null
    for (let i = 0; i < trimmed.length; i += 1) {
        const char = trimmed[i]
        if (quote !== null) {
            if (char === '\\') i += 1
            else if (char === quote) quote = null
            continue
        }
        if (char === '"' || char === "'" || char === '`') {
            quote = char
            continue
        }
        if (char === '{' || char === '[' || char === '(') depth += 1
        else if (char === '}' || char === ']' || char === ')') depth -= 1
        else if (char === ':' && depth === 0) {
            const value = trimmed.slice(i + 1).trim()
            return value.length > 0 ? value : undefined
        }
    }
    return undefined
}

/**
 * Extract the value expressions from the `oc.router({...})` assigned after
 * `marker`. Comments are ignored, optional type annotations between the marker
 * and `= oc.router({` are skipped, and nested object values stay intact.
 */
export function extractRouterContractValues(
    source: string,
    marker: string
): string[] {
    const cleaned = blankComments(source)
    const markerIndex = cleaned.indexOf(marker)
    if (markerIndex === -1) {
        throw new Error(`Contract surface marker not found: ${marker}`)
    }
    const afterMarker = cleaned.slice(markerIndex)
    const match = /(?:=\s*)?oc\.router\s*\(\s*\{/.exec(afterMarker)
    if (match === null) {
        throw new Error(`oc.router({...}) not found after marker: ${marker}`)
    }
    const openIndex = markerIndex + match.index + match[0].length - 1
    const closeIndex = findClosingBrace(cleaned, openIndex)
    if (closeIndex === -1) {
        throw new Error(`Unbalanced oc.router object after marker: ${marker}`)
    }
    const body = cleaned.slice(openIndex + 1, closeIndex)
    return splitTopLevelEntries(body)
        .map(valueOfEntry)
        .filter((value): value is string => value !== undefined)
}

/** Extract the local `const contract = oc.router({...})` values from a spec. */
export function extractSpecRouterContractValues(specSource: string): string[] {
    return extractRouterContractValues(specSource, DEFAULT_SPEC_MARKER)
}

/**
 * Pure coverage evaluation over supplied sources. Returns every violation:
 * missing files, unparseable routers, root contract values missing from the
 * service spec's local router, missing route-collector evidence, and missing
 * BFF surface evidence.
 */
export function evaluateContractSurfaceCoverage(
    input: ContractSurfaceCoverageInput
): ContractSurfaceViolation[] {
    const { pairs, sources } = input
    const violations: ContractSurfaceViolation[] = []

    for (const pair of pairs) {
        const contractSource = sources[pair.contractFile]
        if (contractSource === undefined) {
            violations.push({
                code: 'MISSING_FILE',
                file: pair.contractFile,
                message: `Missing contract root file: ${pair.contractFile}`,
            })
        }
        const specSource = sources[pair.specFile]
        if (specSource === undefined) {
            violations.push({
                code: 'MISSING_FILE',
                file: pair.specFile,
                message: `Missing contract-surface spec file: ${pair.specFile}`,
            })
        }
        if (specSource !== undefined) {
            for (const symbol of [
                'collectContractRoutes',
                'collectControllerRoutes',
            ]) {
                if (!specSource.includes(symbol)) {
                    violations.push({
                        code: 'MISSING_SURFACE_EVIDENCE',
                        file: pair.specFile,
                        message: `${pair.specFile} must contain ${symbol}`,
                    })
                }
            }
        }
        if (contractSource === undefined || specSource === undefined) continue

        let rootValues: string[]
        try {
            rootValues = extractRouterContractValues(
                contractSource,
                pair.rootMarker
            )
        } catch (error) {
            violations.push({
                code: 'INVALID_CONTRACT_ROUTER',
                file: pair.contractFile,
                message: `${pair.contractFile}: ${error instanceof Error ? error.message : String(error)}`,
            })
            continue
        }

        let specValues: string[]
        try {
            specValues = extractRouterContractValues(
                specSource,
                pair.specMarker ?? DEFAULT_SPEC_MARKER
            )
        } catch (error) {
            violations.push({
                code: 'INVALID_CONTRACT_ROUTER',
                file: pair.specFile,
                message: `${pair.specFile}: ${error instanceof Error ? error.message : String(error)}`,
            })
            continue
        }

        const specSet = new Set(specValues)
        const missing = [...new Set(rootValues)]
            .filter((value) => !specSet.has(value))
            .sort()
        for (const value of missing) {
            violations.push({
                code: 'MISSING_CONTRACT_VALUE',
                file: pair.specFile,
                message: `${pair.contractFile} (${pair.rootMarker}) value "${value}" is missing from ${pair.specFile}`,
            })
        }
    }

    const bffSpec = sources[BFF_HTTP_SURFACE_SPEC]
    if (bffSpec === undefined) {
        violations.push({
            code: 'MISSING_FILE',
            file: BFF_HTTP_SURFACE_SPEC,
            message: `Missing required BFF surface spec: ${BFF_HTTP_SURFACE_SPEC}`,
        })
    } else {
        for (const evidence of [
            'collectContractRoutes(appContract)',
            'collectControllerRoutes',
        ]) {
            if (!bffSpec.includes(evidence)) {
                violations.push({
                    code: 'MISSING_BFF_EVIDENCE',
                    file: BFF_HTTP_SURFACE_SPEC,
                    message: `${BFF_HTTP_SURFACE_SPEC} must contain ${evidence}`,
                })
            }
        }
    }

    const appContract = sources[BFF_APP_CONTRACT]
    if (appContract === undefined) {
        violations.push({
            code: 'MISSING_FILE',
            file: BFF_APP_CONTRACT,
            message: `Missing required BFF app contract: ${BFF_APP_CONTRACT}`,
        })
    } else if (
        !/export\s+const\s+appContract\s*=\s*bffContract\b/.test(
            blankComments(appContract)
        )
    ) {
        violations.push({
            code: 'MISSING_BFF_EVIDENCE',
            file: BFF_APP_CONTRACT,
            message: `${BFF_APP_CONTRACT} must export appContract = bffContract`,
        })
    }

    return violations
}

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

function readSources(root: string): Record<string, string> {
    const files = new Set<string>([
        ...CONTRACT_SURFACE_PAIRS.flatMap((pair) => [
            pair.contractFile,
            pair.specFile,
        ]),
        BFF_HTTP_SURFACE_SPEC,
        BFF_APP_CONTRACT,
    ])
    const sources: Record<string, string> = {}
    for (const file of files) {
        const absolute = resolve(root, file)
        if (existsSync(absolute)) {
            sources[file] = readFileSync(absolute, 'utf8')
        }
    }
    return sources
}

function main(): number {
    const violations = evaluateContractSurfaceCoverage({
        pairs: CONTRACT_SURFACE_PAIRS,
        sources: readSources(ROOT),
    })
    if (violations.length === 0) {
        console.log(
            'PASS: contract-surface specs cover all root contract values and BFF surface evidence.'
        )
        return 0
    }
    for (const violation of violations) {
        console.error(`VIOLATION [${violation.code}] ${violation.message}`)
    }
    return 1
}

if (import.meta.main) process.exit(main())
