#!/usr/bin/env bun
import { spawnSync } from 'node:child_process'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    generateSdk,
    SdkGenerationRefusalError,
    type RefusedOperation,
} from '../src/generate-client'

/**
 * Regenerate the standalone SDK in `src/generated/` from an OpenAPI document.
 *
 * The document comes from, in order: `--from <path>`, a checked-in snapshot
 * under the BFF or contracts workspace (Worker A's `openapi:generate`
 * artifact once it lands), or an in-memory `OpenAPIGenerator` run over
 * `bffContract`. `--check` compares instead of writing, which is what CI
 * runs: a contract change that is not reflected in the generated client
 * fails the gate. Exit codes: 0 ok, 1 stale or refused operations, 2 usage
 * or input error.
 */
const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '..', '..', '..')
const outDir = join(here, '..', 'src', 'generated')

export type CliOptions = {
    readonly from: string | undefined
    readonly check: boolean
    readonly allowRefusals: boolean
}

export function parseArgs(argv: readonly string[]): CliOptions {
    let from: string | undefined
    let check = false
    let allowRefusals = false
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index] as string
        if (arg === '--check') {
            check = true
        } else if (arg === '--allow-refusals') {
            allowRefusals = true
        } else if (arg === '--from') {
            const next = argv[index + 1]
            if (next === undefined || next.startsWith('--')) {
                throw new Error('--from needs a path argument.')
            }
            from = next
            index += 1
        } else if (arg === '--help' || arg === '-h') {
            process.stdout.write(
                'Usage: bun scripts/generate-sdk.ts [--from <openapi.json>] [--check] [--allow-refusals]\n'
            )
            process.exit(0)
        } else {
            throw new Error(`unknown argument "${arg}".`)
        }
    }
    return { from, check, allowRefusals }
}

/** Preferred checked-in snapshot locations, first hit wins. */
const SNAPSHOT_CANDIDATES = [
    'apps/api/tier/bff/src/orpc/openapi/snapshot-v1.json',
    'apps/api/tier/bff/src/orpc/openapi/v1.json',
    'apps/api/tier/bff/src/orpc/openapi.json',
    'packages/contracts/bff/openapi/v1.json',
    'packages/contracts/bff/openapi.json',
] as const

/** Directories scanned (sorted) for a `*.json` snapshot when no preferred name hits. */
const SNAPSHOT_DIRS = [
    'apps/api/tier/bff/src/orpc/openapi',
    'packages/contracts/bff/openapi',
] as const

export async function discoverSnapshot(
    root: string
): Promise<string | undefined> {
    for (const candidate of SNAPSHOT_CANDIDATES) {
        const path = join(root, candidate)
        try {
            await readFile(path, 'utf8')
            return path
        } catch {
            // Keep looking.
        }
    }
    for (const dir of SNAPSHOT_DIRS) {
        try {
            const entries = (await readdir(join(root, dir)))
                .filter((name) => name.endsWith('.json'))
                .sort()
            const first = entries[0]
            if (first !== undefined) return join(root, dir, first)
        } catch {
            // Directory may not exist yet (Worker A artifact pending).
        }
    }
    return undefined
}

/**
 * Format generated source with the repo formatter so `--check` compares
 * exactly what `bun fmt` would leave on disk. Falls back to the raw
 * generator output when the formatter is unavailable.
 */
export function formatSource(source: string, filename: string): string {
    try {
        const result = spawnSync(
            'bun',
            ['fmt', `--stdin-filepath=${filename}`],
            {
                input: source,
                encoding: 'utf8',
                // Generated types exceed spawnSync's 1 MiB default stdout
                // buffer; exceeding it truncates output while status stays 0.
                maxBuffer: 64 * 1024 * 1024,
            }
        )
        if (
            result.error !== undefined ||
            result.status !== 0 ||
            typeof result.stdout !== 'string'
        ) {
            return source
        }
        return result.stdout
    } catch {
        return source
    }
}

async function loadDocumentFromFile(path: string): Promise<unknown> {
    const text = await readFile(path, 'utf8')
    const parsed = JSON.parse(text) as unknown
    // Worker A's checked-in snapshot wraps the document:
    // `{ version, contentHash, operationCount, excludedProcedures, document }`.
    if (typeof parsed === 'object' && parsed !== null && 'document' in parsed) {
        const inner = (parsed as { document: unknown }).document
        if (typeof inner === 'object' && inner !== null && 'paths' in inner) {
            return inner
        }
    }
    return parsed
}

/**
 * In-memory fallback: generate the document from `bffContract` with the
 * canonical `OpenAPIGenerator` + Zod converter. Both are dynamic imports
 * with non-literal specifiers: `@orpc/zod` is not a dependency of this
 * package, so a static import would break `bun check` here and only
 * resolve in a workspace that declares it.
 */
async function generateDocumentInMemory(): Promise<unknown> {
    const openApiSpecifier = '@orpc/openapi'
    const contractsSpecifier = '@deployer/bff-contracts'
    const zodSpecifier = '@orpc/zod'
    const openApi = (await import(openApiSpecifier)) as {
        OpenAPIGenerator: new (options: unknown) => {
            generate: (contract: unknown, options: unknown) => Promise<unknown>
        }
    }
    const contracts = (await import(contractsSpecifier)) as {
        bffContract: unknown
    }
    const zod = (await import(zodSpecifier)) as {
        ZodToJsonSchemaConverter: new () => unknown
    }
    const generator = new openApi.OpenAPIGenerator({
        converters: [new zod.ZodToJsonSchemaConverter()],
    })
    return generator.generate(contracts.bffContract, {
        base: {
            info: { title: 'Deployer API', version: '1.0.0' },
            servers: [{ url: '/' }],
        },
    })
}

function printRefusals(refusals: readonly RefusedOperation[]): void {
    for (const refusal of refusals) {
        process.stderr.write(
            `sdk:generate: REFUSED ${refusal.operationId} (${refusal.method} ${refusal.path}): ${refusal.reason}\n`
        )
    }
}

export async function main(argv: readonly string[]): Promise<number> {
    let options: CliOptions
    try {
        options = parseArgs(argv)
    } catch (error) {
        process.stderr.write(
            `sdk:generate: ${error instanceof Error ? error.message : String(error)}\n`
        )
        return 2
    }

    let doc: unknown
    let sourceLabel: string
    try {
        if (options.from !== undefined) {
            const path = resolve(options.from)
            doc = await loadDocumentFromFile(path)
            const rel = relative(repoRoot, path)
            sourceLabel = rel.startsWith('..')
                ? `external document (${basename(path)})`
                : rel
        } else {
            const snapshot = await discoverSnapshot(repoRoot)
            if (snapshot !== undefined) {
                doc = await loadDocumentFromFile(snapshot)
                sourceLabel = relative(repoRoot, snapshot)
            } else {
                doc = await generateDocumentInMemory()
                sourceLabel = 'OpenAPIGenerator(bffContract) in-memory'
            }
        }
    } catch (error) {
        process.stderr.write(
            'sdk:generate: could not load an OpenAPI document. ' +
                'No --from path, no checked-in snapshot under ' +
                'apps/api/tier/bff/src/orpc/openapi/** or packages/contracts/bff/openapi/**, ' +
                'and the in-memory fallback failed (' +
                `${error instanceof Error ? error.message : String(error)}` +
                '). Generate the document with the BFF workspace ' +
                '(apps/api/tier/bff/src/orpc/openapi.ts) and pass --from <openapi.json>.\n'
        )
        return 2
    }

    let generated: ReturnType<typeof generateSdk>
    try {
        generated = generateSdk(doc, {
            allowRefusals: options.allowRefusals,
            sourceLabel,
        })
    } catch (error) {
        if (error instanceof SdkGenerationRefusalError) {
            printRefusals(error.refusals)
            process.stderr.write(
                'sdk:generate: generation refused; fix the document or pass --allow-refusals to emit the manifest.\n'
            )
            return 1
        }
        process.stderr.write(
            `sdk:generate: ${error instanceof Error ? error.message : String(error)}\n`
        )
        return 2
    }

    if (generated.refused.length > 0) {
        printRefusals(generated.refused)
    }

    const files = [
        {
            path: join(outDir, 'types.ts'),
            content: formatSource(
                generated.typesSource,
                join(outDir, 'types.ts')
            ),
        },
        {
            path: join(outDir, 'client.ts'),
            content: formatSource(
                generated.clientSource,
                join(outDir, 'client.ts')
            ),
        },
    ] as const

    if (options.check) {
        let stale = false
        for (const file of files) {
            let existing: string | null = null
            try {
                existing = await readFile(file.path, 'utf8')
            } catch {
                existing = null
            }
            if (existing !== file.content) {
                stale = true
                process.stderr.write(
                    `sdk:generate: ${file.path} is out of date; run \`bun run sdk:generate\`.\n`
                )
            }
        }
        return stale ? 1 : 0
    }

    await mkdir(outDir, { recursive: true })
    for (const file of files) {
        await writeFile(file.path, file.content, 'utf8')
        process.stdout.write(`Wrote ${file.path}\n`)
    }
    process.stdout.write(
        `Generated ${String(generated.operationCount)} operations from ${sourceLabel}.\n`
    )
    return 0
}

if (import.meta.main) {
    process.exitCode = await main(process.argv.slice(2))
}
