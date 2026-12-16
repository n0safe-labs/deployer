/**
 * Registry-driven protocol coverage.
 *
 * One source of truth (`runtimeProcedureRegistry`) is checked against every
 * generated protocol surface:
 *   - checked-in vectors (`protocol/vectors/*.json`) need >=1 success vector
 *     per procedure, not just one vector per category;
 *   - `protocol/openapi.json` needs one operation per procedure and no extra
 *     operation that is absent from the registry;
 *   - `protocol/schema/manifest.json` entries must resolve to checked-in JSON
 *     Schema files and match the generator output;
 *   - the fake agent must actually route every procedure (not 404 fallthrough).
 *
 * This module lives outside G04-owned packages so it can be integrated into
 * `packages/contracts/runtime-protocol/scripts/generate.ts` and
 * `src/drift.ts` later without editing those files here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    RUNTIME_PROCEDURE_REGISTRY,
    RUNTIME_PROTOCOL_VERSION,
} from '../../packages/contracts/runtime-protocol/src/constants'
import { loadVectors } from '../../packages/contracts/runtime-protocol/src/runner'
import { generateArtifacts } from '../../packages/contracts/runtime-protocol/src/artifacts'
import { FakeAgent } from '../../packages/contracts/runtime-protocol/src/fake-agent'

export type ProcedureDefinition = (typeof RUNTIME_PROCEDURE_REGISTRY)[number]

export type ProcedureCoverage = {
    readonly id: string
    readonly method: string
    readonly path: string
    readonly feature: string | null
    readonly scope: string | null
    readonly stream: boolean
    readonly mutation: boolean
    readonly vectors: readonly string[]
    readonly successVectors: readonly string[]
    readonly errorCodes: readonly string[]
    readonly openapi: boolean
    readonly openapiSuccessSchema: boolean
    readonly fakeAgent: boolean | null
}

export type CoverageIssueCode =
    | 'vector-missing-procedure'
    | 'vector-missing-success'
    | 'openapi-missing-operation'
    | 'openapi-extra-operation'
    | 'openapi-missing-success-response'
    | 'schema-missing-file'
    | 'schema-invalid-json'
    | 'schema-manifest-drift'
    | 'schema-artifact-drift'
    | 'fake-agent-missing-route'
    | 'fake-agent-unavailable'
    | 'vector-schema-invalid'

export type CoverageIssue = {
    readonly code: CoverageIssueCode
    readonly procedure?: string
    readonly message: string
}

export type CoverageReport = {
    readonly protocolVersion: number
    readonly generatedAt?: string
    readonly summary: {
        readonly procedures: number
        readonly vectors: number
        readonly withVector: number
        readonly withSuccessVector: number
        readonly withOpenApi: number
        readonly withFakeAgent: number | null
        readonly issues: number
    }
    readonly procedures: readonly ProcedureCoverage[]
    readonly issues: readonly CoverageIssue[]
    readonly ok: boolean
}

const DEFAULT_ROOT = fileURLToPath(new URL('../../', import.meta.url))

function normalize(path: string): string {
    return path.startsWith('/api/') ? path.slice(4) : path
}

function templatePattern(template: string): RegExp {
    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`^${escaped.replace(/\\\{[^/}]+\\\}/g, '[^/]+')}$`)
}

function requestPathWithoutQuery(path: string): string {
    const index = path.indexOf('?')
    return index === -1 ? path : path.slice(0, index)
}

function vectorMatchesProcedure(
    vector: {
        readonly request: { readonly method: string; readonly path: string }
    },
    procedure: ProcedureDefinition
): boolean {
    if (vector.request.method.toUpperCase() !== procedure.method) return false
    const path = normalize(requestPathWithoutQuery(vector.request.path))
    return templatePattern(procedure.path).test(path)
}

function isSuccessVector(vector: {
    readonly expect: { readonly status?: number }
}): boolean {
    const status = vector.expect.status
    return status !== undefined && status >= 200 && status < 300
}

function collectErrorCodes(value: unknown, found: Set<string>): void {
    if (Array.isArray(value)) {
        for (const item of value) collectErrorCodes(item, found)
        return
    }
    if (typeof value !== 'object' || value === null) return
    for (const [key, child] of Object.entries(
        value as Record<string, unknown>
    )) {
        if (key === 'errorCode' && typeof child === 'string') found.add(child)
        else if (
            key === 'code' &&
            typeof child === 'string' &&
            child === child.toUpperCase()
        )
            found.add(child)
        else collectErrorCodes(child, found)
    }
}

function resolvePathParam(path: string): string {
    return path
        .replace('{name}', 'api')
        .replace('{branchId}', '00000000-0000-4000-8000-0000000000b2')
        .replace(/\{[^}]+\}/g, 'probe')
}

type FakeAgentProbe =
    | {
          readonly ok: true
          readonly covered: ReadonlySet<string>
          readonly failures: ReadonlyMap<string, string>
      }
    | { readonly ok: false; readonly message: string }

async function probeFakeAgent(
    procedures: readonly ProcedureDefinition[]
): Promise<FakeAgentProbe> {
    let agent: FakeAgent
    try {
        agent = await FakeAgent.start()
    } catch (error) {
        return {
            ok: false,
            message: `fake agent could not bind its socket: ${error instanceof Error ? error.message : String(error)}`,
        }
    }
    const covered = new Set<string>()
    const failures = new Map<string, string>()
    try {
        const { request } = await import('node:http')
        const send = (
            method: string,
            path: string,
            body?: string
        ): Promise<{ status: number; body: Record<string, unknown> }> =>
            new Promise((resolvePromise, reject) => {
                const headers: Record<string, string> = {
                    authorization: 'Bearer tok_app_full',
                    'x-deployer-runtime-version': String(
                        RUNTIME_PROTOCOL_VERSION
                    ),
                    accept: 'application/json',
                }
                if (body !== undefined) {
                    headers['content-type'] = 'application/json'
                    headers['content-length'] = String(Buffer.byteLength(body))
                }
                const req = request(
                    {
                        socketPath: agent.socketPath,
                        path,
                        method,
                        headers,
                        agent: false,
                    },
                    (res) => {
                        const chunks: Buffer[] = []
                        res.on('data', (chunk: Buffer) => chunks.push(chunk))
                        res.on('end', () => {
                            let parsed: Record<string, unknown> = {}
                            try {
                                parsed = JSON.parse(
                                    Buffer.concat(chunks).toString('utf8')
                                ) as Record<string, unknown>
                            } catch {
                                // 204 and empty bodies are valid here.
                            }
                            resolvePromise({
                                status: res.statusCode ?? 0,
                                body: parsed,
                            })
                        })
                        res.on('error', reject)
                    }
                )
                req.on('error', reject)
                if (body !== undefined) req.end(body)
                else req.end()
            })

        const unknown = await send('GET', '/api/v1/__coverage_unknown__')
        const unknownMessage =
            typeof unknown.body.message === 'string'
                ? unknown.body.message
                : 'Not found'

        for (const procedure of procedures) {
            const path = `/api${resolvePathParam(procedure.path)}`
            const body =
                procedure.method === 'GET' || procedure.method === 'DELETE'
                    ? undefined
                    : '{}'
            try {
                const response = await send(procedure.method, path, body)
                const message =
                    typeof response.body.message === 'string'
                        ? response.body.message
                        : ''
                const isFallthrough =
                    response.status === 404 &&
                    response.body.code === 'NOT_FOUND' &&
                    message === unknownMessage
                if (isFallthrough) {
                    failures.set(
                        procedure.id,
                        `fake agent answered the unknown-route 404 for ${procedure.method} ${path}`
                    )
                } else {
                    covered.add(procedure.id)
                }
            } catch (error) {
                failures.set(
                    procedure.id,
                    `fake agent probe failed: ${error instanceof Error ? error.message : String(error)}`
                )
            }
        }
    } finally {
        await agent.close()
    }
    return { ok: true, covered, failures }
}

export async function checkProtocolCoverage(
    options: {
        readonly rootDir?: string
        readonly probeAgent?: boolean
        readonly now?: string
    } = {}
): Promise<CoverageReport> {
    const rootDir = resolve(options.rootDir ?? DEFAULT_ROOT)
    const issues: CoverageIssue[] = []

    const vectorsDir = join(rootDir, 'protocol/vectors')
    const loaded = loadVectors(vectorsDir)
    const vectors = loaded.ok ? loaded.vectors : []
    if (!loaded.ok) {
        issues.push({
            code: 'vector-schema-invalid',
            message: loaded.reason.message,
        })
    }

    const openapiPath = join(rootDir, 'protocol/openapi.json')
    let openapi: {
        paths?: Record<string, Record<string, unknown>>
    } = {}
    try {
        openapi = JSON.parse(
            readFileSync(openapiPath, 'utf8')
        ) as typeof openapi
    } catch {
        openapi = {}
    }

    const manifestPath = join(rootDir, 'protocol/schema/manifest.json')
    let manifest: { schemas?: { name: string; file: string }[] } = {}
    try {
        manifest = JSON.parse(
            readFileSync(manifestPath, 'utf8')
        ) as typeof manifest
    } catch {
        manifest = {}
    }

    const generated = await generateArtifacts()
    const generatedManifest = generated.files.get(
        'protocol/schema/manifest.json'
    )
    if (
        generatedManifest !== undefined &&
        existsSync(manifestPath) &&
        readFileSync(manifestPath, 'utf8') !== generatedManifest
    ) {
        issues.push({
            code: 'schema-manifest-drift',
            message:
                'protocol/schema/manifest.json differs from generator output',
        })
    }
    for (const entry of manifest.schemas ?? []) {
        const file = join(rootDir, 'protocol/schema', entry.file)
        if (!existsSync(file)) {
            issues.push({
                code: 'schema-missing-file',
                message: `schema manifest entry ${entry.name} is missing file protocol/schema/${entry.file}`,
            })
            continue
        }
        try {
            JSON.parse(readFileSync(file, 'utf8'))
        } catch {
            issues.push({
                code: 'schema-invalid-json',
                message: `protocol/schema/${entry.file} is not valid JSON`,
            })
        }
        const generatedFile = generated.files.get(
            `protocol/schema/${entry.file}`
        )
        if (
            generatedFile !== undefined &&
            readFileSync(file, 'utf8') !== generatedFile
        ) {
            issues.push({
                code: 'schema-artifact-drift',
                message: `protocol/schema/${entry.file} differs from generator output`,
            })
        }
    }

    // Every OpenAPI operation must belong to the registry.
    const registryOperations = new Set(
        RUNTIME_PROCEDURE_REGISTRY.map(
            (entry) => `${entry.method} ${normalize(entry.path)}`
        )
    )
    const openapiOperations = new Set<string>()
    for (const [path, item] of Object.entries(openapi.paths ?? {})) {
        if (typeof item !== 'object' || item === null) continue
        for (const method of Object.keys(item)) {
            if (['get', 'post', 'put', 'delete', 'patch'].includes(method)) {
                openapiOperations.add(
                    `${method.toUpperCase()} ${normalize(path)}`
                )
            }
        }
    }
    for (const operation of openapiOperations) {
        if (!registryOperations.has(operation)) {
            issues.push({
                code: 'openapi-extra-operation',
                message: `OpenAPI operation ${operation} is not in runtimeProcedureRegistry`,
            })
        }
    }

    const probe =
        options.probeAgent === false
            ? null
            : await probeFakeAgent(RUNTIME_PROCEDURE_REGISTRY)
    if (probe !== null && !probe.ok) {
        issues.push({ code: 'fake-agent-unavailable', message: probe.message })
    }

    const procedures: ProcedureCoverage[] = []
    for (const procedure of RUNTIME_PROCEDURE_REGISTRY) {
        const matching = vectors.filter((entry) =>
            vectorMatchesProcedure(entry.vector, procedure)
        )
        const success = matching.filter((entry) =>
            isSuccessVector(entry.vector)
        )
        const errorCodes = new Set<string>()
        for (const entry of matching) {
            collectErrorCodes(entry.vector.expect, errorCodes)
        }

        const operationKey = `${procedure.method} ${normalize(procedure.path)}`
        const openapiItem = openapi.paths?.[`/api${normalize(procedure.path)}`]
        const operation = openapiItem?.[procedure.method.toLowerCase()] as
            Record<string, unknown> | undefined
        const openapiCovered = operation !== undefined
        const successSchema = (() => {
            if (operation === undefined) return false
            const responses = operation.responses as
                Record<string, unknown> | undefined
            if (responses === undefined) return false
            const success = Object.entries(responses).find(([status]) =>
                status.startsWith('2')
            )
            if (success === undefined) return false
            const content = (
                success[1] as { content?: Record<string, unknown> }
            )?.content
            // 204 has no content; SSE and JSON responses must carry a schema.
            if (success[0] === '204') return true
            return content !== undefined && Object.keys(content).length > 0
        })()

        const fakeAgentCovered =
            probe === null || !probe.ok ? null : probe.covered.has(procedure.id)

        const coverage: ProcedureCoverage = {
            id: procedure.id,
            method: procedure.method,
            path: `/api${normalize(procedure.path)}`,
            feature: procedure.feature,
            scope: procedure.scope,
            stream: 'stream' in procedure && procedure.stream === true,
            mutation: 'mutation' in procedure && procedure.mutation === true,
            vectors: matching.map((entry) => entry.vector.name),
            successVectors: success.map((entry) => entry.vector.name),
            errorCodes: [...errorCodes].sort(),
            openapi: openapiCovered,
            openapiSuccessSchema: successSchema,
            fakeAgent: fakeAgentCovered,
        }
        procedures.push(coverage)

        if (matching.length === 0) {
            issues.push({
                code: 'vector-missing-procedure',
                procedure: procedure.id,
                message: `${procedure.id} (${operationKey}) has no conformance vector`,
            })
        }
        if (success.length === 0) {
            issues.push({
                code: 'vector-missing-success',
                procedure: procedure.id,
                message: `${procedure.id} (${operationKey}) has no success-path conformance vector`,
            })
        }
        if (!openapiCovered) {
            issues.push({
                code: 'openapi-missing-operation',
                procedure: procedure.id,
                message: `${procedure.id} (${operationKey}) is missing from protocol/openapi.json`,
            })
        } else if (!successSchema) {
            issues.push({
                code: 'openapi-missing-success-response',
                procedure: procedure.id,
                message: `${procedure.id} (${operationKey}) has no 2xx response schema in OpenAPI`,
            })
        }
        if (probe !== null && probe.ok && !probe.covered.has(procedure.id)) {
            issues.push({
                code: 'fake-agent-missing-route',
                procedure: procedure.id,
                message:
                    probe.failures.get(procedure.id) ??
                    `${procedure.id} is not routed by the fake agent`,
            })
        }
    }

    return {
        protocolVersion: RUNTIME_PROTOCOL_VERSION,
        ...(options.now === undefined ? {} : { generatedAt: options.now }),
        summary: {
            procedures: RUNTIME_PROCEDURE_REGISTRY.length,
            vectors: vectors.length,
            withVector: procedures.filter((entry) => entry.vectors.length > 0)
                .length,
            withSuccessVector: procedures.filter(
                (entry) => entry.successVectors.length > 0
            ).length,
            withOpenApi: procedures.filter((entry) => entry.openapi).length,
            withFakeAgent:
                probe !== null && probe.ok ? probe.covered.size : null,
            issues: issues.length,
        },
        procedures,
        issues,
        ok: issues.length === 0,
    }
}

export function formatCoverageReport(report: CoverageReport): string {
    const lines = [
        `Registry coverage: procedures=${String(report.summary.procedures)} withVector=${String(report.summary.withVector)} withSuccessVector=${String(report.summary.withSuccessVector)} withOpenApi=${String(report.summary.withOpenApi)} withFakeAgent=${report.summary.withFakeAgent === null ? 'skipped' : String(report.summary.withFakeAgent)} issues=${String(report.issues.length)}`,
    ]
    for (const issue of report.issues) {
        lines.push(
            `- ${issue.code}${issue.procedure === undefined ? '' : ` [${issue.procedure}]`}: ${issue.message}`
        )
    }
    return `${lines.join('\n')}\n`
}

export function writeCoverageReport(
    report: CoverageReport,
    path: string
): void {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
}

/** Used by the CLI script; never touches network beyond the local UDS. */
export async function main(argv: readonly string[]): Promise<number> {
    let rootDir: string | undefined
    let json = false
    let writePath: string | undefined
    let probeAgent = true
    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]
        if (arg === '--json') json = true
        else if (arg === '--no-fake-agent') probeAgent = false
        else if (arg === '--root') {
            rootDir = argv[index + 1]
            index += 1
        } else if (arg === '--write') {
            writePath =
                argv[index + 1] ??
                join(
                    rootDir ?? DEFAULT_ROOT,
                    'scripts/g05/protocol-coverage.json'
                )
            if (
                argv[index + 1] !== undefined &&
                !argv[index + 1]?.startsWith('--')
            ) {
                index += 1
            }
        } else if (arg === '--help' || arg === '-h') {
            process.stdout.write(
                'Usage: check-registry-coverage.ts [--root <dir>] [--json] [--write [path]] [--no-fake-agent]\n'
            )
            return 0
        } else {
            process.stderr.write(`Unknown argument: ${String(arg)}\n`)
            return 2
        }
    }
    const report = await checkProtocolCoverage({
        ...(rootDir === undefined ? {} : { rootDir }),
        probeAgent,
        now: new Date().toISOString(),
    })
    if (writePath !== undefined) writeCoverageReport(report, resolve(writePath))
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    else process.stdout.write(formatCoverageReport(report))
    return report.ok ? 0 : 1
}

if (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
    process.exitCode = await main(process.argv.slice(2))
}
