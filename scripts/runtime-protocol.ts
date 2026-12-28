#!/usr/bin/env bun
/**
 * Generate and check the runtime protocol artifacts.
 *
 * The OpenAPI 3.1 document and JSON Schema bundle are derived from the real
 * `@deployer/runtime-app-contracts` Zod schemas. Under Bun the contract source
 * is imported; under Node the pre-built `dist/index.mjs` is imported so the
 * checked-in artifacts can be regenerated without Bun.
 *
 * Usage:
 *   bun --bun scripts/runtime-protocol.ts [generate]
 *   bun --bun scripts/runtime-protocol.ts --check
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const PROTOCOL_DIR = join(ROOT, 'protocol')
export const ARTIFACT_DIRS = ['openapi', 'schema'] as const
const JSON_SCHEMA_DRAFT = 'https://json-schema.org/draft/2020-12/schema'

type ArtifactMap = Record<string, string>

export type ArtifactComparison = {
    readonly path: string
    readonly kind: 'missing' | 'extra' | 'mismatch'
    readonly detail?: string
    readonly patch?: string
}

export type GeneratedProtocol = {
    readonly openApi: Record<string, unknown>
    readonly artifacts: ArtifactMap
}

/** Recursively sort object keys; array order is part of the contract. */
export function canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => canonicalize(item))
    }
    if (value !== null && typeof value === 'object') {
        const source = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(source).sort()) {
            const child = source[key]
            if (child !== undefined) sorted[key] = canonicalize(child)
        }
        return sorted
    }
    return value
}

/** Deterministic two-space JSON with a trailing newline. */
export function canonicalJson(value: unknown): string {
    return `${JSON.stringify(canonicalize(value), null, 2)}\n`
}

function firstLineDiff(expected: string, actual: string): string {
    const expectedLines = expected.split('\n')
    const actualLines = actual.split('\n')
    const count = Math.max(expectedLines.length, actualLines.length)
    for (let index = 0; index < count; index += 1) {
        const left = expectedLines[index]
        const right = actualLines[index]
        if (left === right) continue
        const clip = (line: string | undefined): string => {
            const text = line === undefined ? '<missing>' : JSON.stringify(line)
            return text.length > 100 ? `${text.slice(0, 97)}...` : text
        }
        return `line ${String(index + 1)}: expected ${clip(left)} got ${clip(right)}`
    }
    return 'content differs without a line difference'
}

const PATCH_MAX_LINES = 40
const PATCH_MAX_CHARS = 4000

function boundedPatch(path: string, expected: string, actual: string): string {
    const patch = [
        `--- expected/${path}`,
        `+++ actual/${path}`,
        Bun.diff.createPatch(expected, actual, { context: 3 }),
    ].join('\n')
    const lines = patch.split('\n')
    let text = patch
    if (lines.length > PATCH_MAX_LINES) {
        const omitted = lines.length - PATCH_MAX_LINES
        text = `${lines.slice(0, PATCH_MAX_LINES).join('\n')}\n... (patch truncated: ${String(omitted)} more lines)`
    }
    if (text.length > PATCH_MAX_CHARS) {
        text = `${text.slice(0, PATCH_MAX_CHARS)}\n... (patch truncated at ${String(PATCH_MAX_CHARS)} chars)`
    }
    return text
}

/** Compare generated artifacts (expected) to checked-in/other artifacts. */
export function compareArtifacts(
    expected: ArtifactMap,
    actual: ArtifactMap
): ArtifactComparison[] {
    const paths = [
        ...new Set([...Object.keys(expected), ...Object.keys(actual)]),
    ].sort()
    const diffs: ArtifactComparison[] = []
    for (const path of paths) {
        const left = expected[path]
        const right = actual[path]
        if (left === undefined) {
            diffs.push({ path, kind: 'extra' })
        } else if (right === undefined) {
            diffs.push({ path, kind: 'missing' })
        } else if (left !== right) {
            diffs.push({
                path,
                kind: 'mismatch',
                detail: firstLineDiff(left, right),
                patch: boundedPatch(path, left, right),
            })
        }
    }
    return diffs
}

function isRecord(value: unknown): value is Record<string, any> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function findPackageRoot(resolvedPath: string, packageName: string): string {
    let dir = dirname(resolvedPath)
    for (let depth = 0; depth < 12; depth += 1) {
        const packageJson = join(dir, 'package.json')
        if (existsSync(packageJson)) {
            const parsed = JSON.parse(readFileSync(packageJson, 'utf8')) as {
                name?: string
            }
            if (parsed.name === packageName) return dir
        }
        const parent = dirname(dir)
        if (parent === dir) break
        dir = parent
    }
    throw new Error(
        `Cannot locate package.json for ${packageName} from ${resolvedPath}`
    )
}

function pickImportTarget(entry: unknown): string | undefined {
    if (typeof entry === 'string') return entry
    if (Array.isArray(entry)) {
        for (const item of entry) {
            const target = pickImportTarget(item)
            if (target !== undefined) return target
        }
        return undefined
    }
    if (!isRecord(entry)) return undefined
    for (const condition of [
        'import',
        'browser',
        'default',
        'node',
        'require',
    ]) {
        if (condition in entry) {
            const target = pickImportTarget(entry[condition])
            if (target !== undefined) return target
        }
    }
    return undefined
}

function resolveExportTarget(
    root: string,
    packageJson: Record<string, any>,
    subpath: string
): string | undefined {
    const exportsField = packageJson.exports
    if (exportsField === undefined) return undefined
    if (typeof exportsField === 'string') {
        return subpath === '.' ? exportsField : undefined
    }
    if (!isRecord(exportsField)) return undefined

    // Some packages use the conditions object directly at the root.
    if (
        subpath === '.' &&
        !Object.keys(exportsField).some((key) => key.startsWith('.'))
    ) {
        return pickImportTarget(exportsField)
    }
    if (Object.prototype.hasOwnProperty.call(exportsField, subpath)) {
        return pickImportTarget(exportsField[subpath])
    }
    for (const key of Object.keys(exportsField)) {
        if (!key.includes('*')) continue
        const [prefix, suffix] = key.split('*')
        if (
            subpath.startsWith(prefix ?? '') &&
            subpath.endsWith(suffix ?? '') &&
            subpath.length >= (prefix?.length ?? 0) + (suffix?.length ?? 0)
        ) {
            const capture = subpath.slice(
                prefix?.length ?? 0,
                subpath.length - (suffix?.length ?? 0)
            )
            const target = pickImportTarget(exportsField[key])
            if (target !== undefined) return target.replace('*', capture)
        }
    }
    return undefined
}

function moduleFileUrl(
    from: { resolve(specifier: string): string },
    specifier: string
): string {
    const resolved = from.resolve(specifier)
    const packageName = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : (specifier.split('/')[0] ?? specifier)
    const subpath =
        specifier === packageName
            ? '.'
            : `./${specifier.slice(packageName.length + 1)}`
    const root = findPackageRoot(resolved, packageName)
    const packageJson = JSON.parse(
        readFileSync(join(root, 'package.json'), 'utf8')
    ) as Record<string, any>
    const target = resolveExportTarget(root, packageJson, subpath)
    if (target !== undefined) {
        const file = resolve(root, target)
        if (existsSync(file)) return pathToFileURL(file).href
    }
    return pathToFileURL(resolved).href
}

async function loadProtocolModules() {
    const contractsDir = join(ROOT, 'packages/contracts/runtime-app')
    const contractsRequire = createRequire(join(contractsDir, 'package.json'))
    const isBun = (globalThis as { Bun?: unknown }).Bun !== undefined

    let contracts: Record<string, any>
    if (isBun) {
        const sourcePath = join(contractsDir, 'index.ts')
        contracts = (await import(pathToFileURL(sourcePath).href)) as Record<
            string,
            any
        >
    } else {
        const distPath = join(contractsDir, 'dist/index.mjs')
        if (!existsSync(distPath)) {
            throw new Error(
                `Missing built runtime-app contracts at ${distPath}. ` +
                    'Build packages/contracts/runtime-app first, or run this script with Bun.'
            )
        }
        contracts = (await import(pathToFileURL(distPath).href)) as Record<
            string,
            any
        >
    }

    const { openapiModule, zodModule, contractModule, orpcUtilsStandard } =
        await Promise.allKeyed({
            openapiModule: import(
                moduleFileUrl(contractsRequire, '@orpc/openapi')
            ),
            zodModule: import(moduleFileUrl(contractsRequire, '@orpc/zod')),
            contractModule: import(
                moduleFileUrl(contractsRequire, '@orpc/contract')
            ),
            orpcUtilsStandard: import(
                moduleFileUrl(
                    contractsRequire,
                    '@deployer/orpc-utils/standard-errors'
                )
            ),
        })

    return {
        contracts,
        OpenAPIGenerator: openapiModule.OpenAPIGenerator,
        ZodToJsonSchemaConverter: zodModule.ZodToJsonSchemaConverter,
        oc: contractModule.oc,
        standardDomainErrorPayloadSchema:
            orpcUtilsStandard.standardDomainErrorPayloadSchema,
    } as {
        contracts: Record<string, any>
        OpenAPIGenerator: new (options: { converters: unknown[] }) => {
            generate(
                router: unknown,
                options: Record<string, unknown>
            ): Promise<Record<string, unknown>>
        }
        ZodToJsonSchemaConverter: new () => {
            convert(
                schema: unknown,
                direction: 'input' | 'output'
            ): [Record<string, unknown>, boolean]
        }
        oc: { router(routes: Record<string, unknown>): unknown }
        standardDomainErrorPayloadSchema: unknown
    }
}

function requireSchema(contracts: Record<string, any>, name: string): unknown {
    const schema = contracts[name]
    if (schema === undefined) {
        throw new Error(
            `Runtime contract module does not export expected schema '${name}'`
        )
    }
    return schema
}

function contractOutputSchema(contract: unknown, name: string): unknown {
    const definition = isRecord(contract) ? contract['~orpc'] : undefined
    const outputSchemas = isRecord(definition)
        ? definition.outputSchemas
        : undefined
    const schema = Array.isArray(outputSchemas) ? outputSchemas[0] : undefined
    if (schema === undefined) {
        throw new Error(
            `Runtime contract '${name}' does not expose an output schema`
        )
    }
    return schema
}

export async function buildProtocolArtifacts(): Promise<GeneratedProtocol> {
    const {
        contracts,
        OpenAPIGenerator,
        ZodToJsonSchemaConverter,
        oc,
        standardDomainErrorPayloadSchema,
    } = await loadProtocolModules()

    const router = oc.router({
        meta: contracts.runtimeMetaContract,
        discovery: contracts.runtimeDiscoveryContract,
        config: contracts.runtimeConfigContract,
        flags: contracts.runtimeFlagsContract,
        logs: contracts.runtimeLogsContract,
        metrics: contracts.runtimeMetricsContract,
        jobs: contracts.runtimeJobsContract,
    })

    const converter = new ZodToJsonSchemaConverter()
    const generator = new OpenAPIGenerator({ converters: [converter] })
    const openApi = await generator.generate(router, {
        version: '3.1.0',
        base: { info: { title: 'Deployer runtime', version: '1' } },
    })

    const schemaEntries: Array<[string, unknown]> = [
        [
            'runtime-info.schema.json',
            requireSchema(contracts, 'runtimeInfoSchema'),
        ],
        [
            'runtime-whoami.schema.json',
            requireSchema(contracts, 'runtimeWhoamiSchema'),
        ],
        [
            'runtime-service.schema.json',
            requireSchema(contracts, 'runtimeServiceSchema'),
        ],
        [
            'runtime-service-name.schema.json',
            requireSchema(contracts, 'runtimeServiceNameSchema'),
        ],
        [
            'runtime-log-line.schema.json',
            requireSchema(contracts, 'runtimeLogLineSchema'),
        ],
        [
            'runtime-log-level.schema.json',
            requireSchema(contracts, 'runtimeLogLevelSchema'),
        ],
        [
            'runtime-log-stream.schema.json',
            requireSchema(contracts, 'runtimeLogStreamSchema'),
        ],
        [
            'runtime-logs-page.schema.json',
            requireSchema(contracts, 'runtimeLogsPageSchema'),
        ],
        [
            'runtime-logs-query.schema.json',
            requireSchema(contracts, 'runtimeLogsQuerySchema'),
        ],
        [
            'runtime-logs-stream-query.schema.json',
            requireSchema(contracts, 'runtimeLogsStreamQuerySchema'),
        ],
        [
            'runtime-container-metrics.schema.json',
            requireSchema(contracts, 'runtimeContainerMetricsSchema'),
        ],
        [
            'runtime-metrics-snapshot.schema.json',
            requireSchema(contracts, 'runtimeMetricsSnapshotSchema'),
        ],
        [
            'runtime-feature.schema.json',
            requireSchema(contracts, 'runtimeFeatureSchema'),
        ],
        [
            'runtime-protocol-version.schema.json',
            requireSchema(contracts, 'runtimeProtocolVersionSchema'),
        ],
        [
            'runtime-discovery-services.schema.json',
            contractOutputSchema(
                contracts.runtimeListServicesContract,
                'runtimeListServicesContract'
            ),
        ],
        [
            'runtime-config-snapshot.schema.json',
            requireSchema(contracts, 'runtimeConfigSnapshotSchema'),
        ],
        [
            'runtime-flags-evaluations.schema.json',
            requireSchema(contracts, 'runtimeFlagsEvaluationsSchema'),
        ],
        [
            'runtime-job-schedule.schema.json',
            requireSchema(contracts, 'runtimeJobScheduleSchema'),
        ],
        [
            'runtime-job-run.schema.json',
            requireSchema(contracts, 'runtimeJobRunSchema'),
        ],
        [
            'runtime-jobs-list.schema.json',
            contractOutputSchema(
                contracts.runtimeJobsListContract,
                'runtimeJobsListContract'
            ),
        ],
        [
            'runtime-job-runs.schema.json',
            contractOutputSchema(
                contracts.runtimeJobsListRunsContract,
                'runtimeJobsListRunsContract'
            ),
        ],
        [
            'standard-error-payload.schema.json',
            standardDomainErrorPayloadSchema,
        ],
    ]

    const artifacts: ArtifactMap = {}
    artifacts['openapi/runtime-v1.json'] = canonicalJson(openApi)

    for (const [file, schema] of schemaEntries) {
        const [converted] = converter.convert(schema, 'output')
        artifacts[`schema/${file}`] = canonicalJson({
            $schema: JSON_SCHEMA_DRAFT,
            ...converted,
        })
    }

    return { openApi, artifacts }
}

function listArtifactFiles(
    baseDir: string,
    relativeDir: string,
    out: ArtifactMap
): void {
    const dir = join(baseDir, relativeDir)
    if (!existsSync(dir)) return
    const entries = readdirSync(dir, { withFileTypes: true }).sort(
        (left, right) => left.name.localeCompare(right.name)
    )
    for (const entry of entries) {
        const relativePath = `${relativeDir}/${entry.name}`
        if (entry.isDirectory()) {
            listArtifactFiles(baseDir, relativePath, out)
        } else if (entry.isFile()) {
            out[relativePath] = readFileSync(
                join(baseDir, relativePath),
                'utf8'
            )
        }
    }
}

/** Read only generated artifact directories (`openapi`, `schema`) under baseDir. */
export function readArtifactDirs(baseDir: string): ArtifactMap {
    const out: ArtifactMap = {}
    for (const dir of ARTIFACT_DIRS) {
        listArtifactFiles(baseDir, dir, out)
    }
    return out
}

function writeArtifacts(baseDir: string, artifacts: ArtifactMap): void {
    for (const [relativePath, content] of Object.entries(artifacts).sort(
        ([a], [b]) => a.localeCompare(b)
    )) {
        const target = join(baseDir, relativePath)
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, content)
    }
}

async function generateCommand(): Promise<number> {
    const { artifacts } = await buildProtocolArtifacts()
    const targetDir = join(ROOT, 'protocol')
    for (const dir of ARTIFACT_DIRS) {
        rmSync(join(targetDir, dir), { recursive: true, force: true })
    }
    writeArtifacts(targetDir, artifacts)
    console.log(
        `Wrote ${String(Object.keys(artifacts).length)} protocol artifacts under protocol/{openapi,schema}`
    )
    return 0
}

async function checkCommand(): Promise<number> {
    const tempDir = mkdtempSync(join(tmpdir(), 'deployer-protocol-'))
    try {
        const { artifacts } = await buildProtocolArtifacts()
        writeArtifacts(tempDir, artifacts)
        const generated = readArtifactDirs(tempDir)
        const checkedIn = readArtifactDirs(PROTOCOL_DIR)
        const diffs = compareArtifacts(generated, checkedIn)
        if (diffs.length > 0) {
            for (const diff of diffs) {
                const path = `protocol/${diff.path}`
                if (diff.kind === 'missing') {
                    console.error(`MISSING: ${path} (not checked in)`)
                } else if (diff.kind === 'extra') {
                    console.error(`EXTRA: ${path} (not generated)`)
                } else {
                    console.error(
                        `MISMATCH: ${path} — ${diff.detail ?? 'differs'}`
                    )
                    if (diff.patch !== undefined) {
                        for (const line of diff.patch.split('\n')) {
                            console.error(`  ${line}`)
                        }
                    }
                }
            }
            console.error(
                `FAIL: ${String(diffs.length)} protocol artifact difference(s). Run bun run protocol:generate.`
            )
            return 1
        }
        console.log(
            `OK: ${String(Object.keys(checkedIn).length)} protocol artifacts are up to date`
        )
        return 0
    } finally {
        rmSync(tempDir, { recursive: true, force: true })
    }
}

const USAGE = `Usage: runtime-protocol.ts [generate|--check]

  generate (default)  Write protocol/openapi/runtime-v1.json and protocol/schema/*.json
  --check             Regenerate in a temp dir and compare exact files/bytes
  -h, --help          Show this help`

async function main(argv: readonly string[]): Promise<number> {
    if (argv.length === 0 || (argv.length === 1 && argv[0] === 'generate')) {
        return generateCommand()
    }
    if (argv.length === 1 && argv[0] === '--check') {
        return checkCommand()
    }
    if (argv.length === 1 && (argv[0] === '--help' || argv[0] === '-h')) {
        console.log(USAGE)
        return 0
    }
    console.error(`Unknown arguments: ${argv.join(' ')}\n\n${USAGE}`)
    return 1
}

const invokedDirectly =
    (import.meta as { main?: boolean }).main === true ||
    (process.argv[1] !== undefined &&
        resolve(process.argv[1]) === fileURLToPath(import.meta.url))

if (invokedDirectly) {
    main(process.argv.slice(2)).then(
        (code) => {
            process.exitCode = code
        },
        (error: unknown) => {
            console.error(
                `runtime-protocol failed: ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
            process.exitCode = 1
        }
    )
}
