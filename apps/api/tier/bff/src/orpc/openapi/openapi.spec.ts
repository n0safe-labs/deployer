import { readFileSync } from 'node:fs'
import path from 'node:path'

import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod/v4'

import { appContract } from '../app-contract'

import {
    checkCompleteness,
    collectContractProcedurePaths,
    emittedOperationIds,
    OPERATION_METHODS,
    type CompletenessProblem,
} from './completeness'
import {
    CONTRACT_EXCLUDED_PATHS,
    EXCLUDED_PROCEDURES,
    PEER_ONLY_EXCLUDED_PATHS,
    type ExcludedProcedure,
} from './exclusions'
import { generateOpenApiSpec } from './generate'
import { API_KEY_HEADER_NAME, SESSION_COOKIE_NAME } from './security-schemes'
import {
    buildSnapshotArtifact,
    contentHashOf,
    OPENAPI_SNAPSHOT_VERSION,
    OPENAPI_VERSION_PIN,
    type OpenApiDocumentV1,
    type OpenApiSnapshotArtifact,
} from './snapshot'

import type { OpenApiPathItem } from './snapshot-types'

/**
 * The public OpenAPI document must be complete, versioned, and honest.
 *
 * ── WHY GENERATE FOR REAL HERE ───────────────────────────────────────────────
 * A mocked contract proves the comparator, not the document. These specs run
 * the production generator against the composed `bffContract` (the same walk
 * the served `/openapi.json` performs), so a procedure added without being
 * described, an exclusion gone stale, a duplicate alias target vanishing, or
 * a streaming procedure losing its `text/event-stream` rendering all fail
 * here — offline, before anything is served or snapshotted.
 */

const STREAMING_OPERATION_IDS = [
    'releases.logStream',
    'fleet.imageScan',
    'fleet.activityStream',
    'mesh.topologyStream',
    'requests.stream',
    'builds.logStream',
    'containers.metrics',
    'containers.terminalStream',
    'databases.importExecutionStream',
    'serviceObservability.logsStream',
    'serviceObservability.metricsStream',
    'logs.stream',
] as const

const STANDARD_ERROR_STATUSES = [
    '400',
    '401',
    '403',
    '404',
    '409',
    '424',
    '502',
]

let document: OpenApiDocumentV1
let contractPaths: readonly string[]

beforeAll(async () => {
    contractPaths = await collectContractProcedurePaths(appContract)
    document = await generateOpenApiSpec()
})

function operationsById(
    doc: OpenApiDocumentV1
): Map<string, { path: string; responses: Record<string, unknown> }> {
    const byId = new Map<
        string,
        { path: string; responses: Record<string, unknown> }
    >()
    // The generator's type package is not resolvable here; narrow once.
    const paths = doc.paths as unknown as
        Record<string, OpenApiPathItem> | undefined
    for (const [pathKey, pathItem] of Object.entries(paths ?? {})) {
        for (const method of OPERATION_METHODS) {
            const operation = pathItem[method]
            if (operation?.operationId !== undefined) {
                byId.set(operation.operationId, {
                    path: pathKey,
                    responses: operation.responses ?? {},
                })
            }
        }
    }
    return byId
}

describe('openapi completeness (pure comparator)', () => {
    const syntheticExclusions: readonly ExcludedProcedure[] = [
        {
            procedurePath: 'gone.broken',
            reason: 'generator-unsupported-input-structure',
            kind: 'contract',
            detail: 'synthetic',
        },
        {
            procedurePath: 'alias.loser',
            reason: 'duplicate-alias',
            kind: 'contract',
            emittedAs: 'alias.winner',
            detail: 'synthetic',
        },
        {
            procedurePath: 'peer.secret',
            reason: 'peer-only',
            kind: 'peer-only',
            detail: 'synthetic',
        },
    ]

    function kinds(problems: CompletenessProblem[]): string[] {
        return problems.map((problem) => problem.kind).sort()
    }

    it('passes when emitted is exactly contract minus exclusions', () => {
        const problems = checkCompleteness(
            {
                contractPaths: [
                    'a.b',
                    'gone.broken',
                    'alias.loser',
                    'alias.winner',
                ],
                emittedOperationIds: ['a.b', 'alias.winner'],
            },
            syntheticExclusions
        )
        expect(problems).toEqual([])
    })

    it('fails when a procedure is neither described nor excluded', () => {
        const problems = checkCompleteness(
            {
                contractPaths: ['a.b', 'a.c', 'gone.broken', 'alias.winner'],
                emittedOperationIds: ['a.b', 'alias.winner'],
            },
            syntheticExclusions
        )
        // `alias.loser` is stale in this synthetic contract, `a.c` undescribed.
        expect(kinds(problems)).toEqual(
            expect.arrayContaining(['undescribed-procedure', 'stale-exclusion'])
        )
        expect(
            problems.find((problem) => problem.kind === 'undescribed-procedure')
                ?.procedurePath
        ).toBe('a.c')
    })

    it('fails on duplicate and missing operationIds and unknown operations', () => {
        const problems = checkCompleteness(
            {
                contractPaths: ['a.b', 'gone.broken', 'alias.winner'],
                emittedOperationIds: ['a.b', 'a.b', 'ghost.op', undefined],
            },
            syntheticExclusions
        )
        expect(kinds(problems)).toEqual(
            expect.arrayContaining([
                'duplicate-operation-id',
                'unknown-operation',
                'missing-operation-id',
                'duplicate-alias-target-missing',
            ])
        )
    })

    it('fails when an excluded or peer-only procedure is emitted or composed', () => {
        const problems = checkCompleteness(
            {
                contractPaths: [
                    'a.b',
                    'gone.broken',
                    'alias.winner',
                    'peer.secret',
                ],
                emittedOperationIds: ['a.b', 'gone.broken', 'alias.winner'],
            },
            syntheticExclusions
        )
        expect(kinds(problems)).toEqual(
            expect.arrayContaining([
                'excluded-but-emitted',
                'peer-only-composed',
                'stale-exclusion',
            ])
        )
    })
})

describe('the generated v1 document', () => {
    it('really walked a contract and generated operations', () => {
        expect(contractPaths.length).toBeGreaterThan(0)
        expect(emittedOperationIds(document).length).toBeGreaterThan(0)
    })

    it('is pinned to OpenAPI 3.1.0', () => {
        expect(document.openapi).toBe(OPENAPI_VERSION_PIN)
        expect(document.openapi).toBe('3.1.0')
    })

    it('describes exactly the contract minus the declared exclusions', () => {
        const emitted = emittedOperationIds(document)
        const emittedSet = new Set(
            emitted.filter((id): id is string => id !== undefined)
        )
        const expected = new Set(
            contractPaths.filter(
                (pathKey) => !CONTRACT_EXCLUDED_PATHS.has(pathKey)
            )
        )
        expect(emittedSet).toEqual(expected)
        // operationIds are the deterministic dotted procedure paths.
        for (const id of emittedSet) expect(contractPaths).toContain(id)
    })

    it('has unique operationIds', () => {
        const emitted = emittedOperationIds(document)
        expect(emitted).not.toContain(undefined)
        expect(new Set(emitted).size).toBe(emitted.length)
    })

    it('omits every excluded procedure and keeps duplicate-alias targets', () => {
        const emittedSet = new Set(emittedOperationIds(document))
        for (const excludedPath of CONTRACT_EXCLUDED_PATHS) {
            expect(emittedSet.has(excludedPath)).toBe(false)
        }
        for (const entry of EXCLUDED_PROCEDURES) {
            if (entry.emittedAs !== undefined) {
                expect(emittedSet.has(entry.emittedAs)).toBe(true)
            }
        }
        for (const peerOnlyPath of PEER_ONLY_EXCLUDED_PATHS) {
            expect(contractPaths).not.toContain(peerOnlyPath)
            expect(emittedSet.has(peerOnlyPath)).toBe(false)
        }
    })

    it('publishes the real security schemes', () => {
        const schemes = document.components?.securitySchemes ?? {}
        expect(Object.keys(schemes).sort()).toEqual(
            ['apiKeyHeader', 'bearerAuth', 'sessionCookie'].sort()
        )
        expect(schemes.sessionCookie).toMatchObject({
            type: 'apiKey',
            in: 'cookie',
            name: SESSION_COOKIE_NAME,
        })
        expect(SESSION_COOKIE_NAME).toBe('better-auth.session_token')
        expect(schemes.bearerAuth).toMatchObject({
            type: 'http',
            scheme: 'bearer',
        })
        expect(schemes.apiKeyHeader).toMatchObject({
            type: 'apiKey',
            in: 'header',
            name: API_KEY_HEADER_NAME,
        })
        expect(API_KEY_HEADER_NAME).toBe('x-api-key')
    })

    it('carries a typed standard error response for every standard status', () => {
        const byId = operationsById(document)
        expect(byId.size).toBeGreaterThan(0)
        for (const [operationId, operation] of byId) {
            for (const status of STANDARD_ERROR_STATUSES) {
                expect(
                    operation.responses,
                    `${operationId} is missing its ${status} error response`
                ).toHaveProperty(status)
            }
        }
        const schemas = document.components?.schemas ?? {}
        expect(schemas.StandardDomainErrorData).toBeDefined()
        for (const status of STANDARD_ERROR_STATUSES) {
            expect(schemas[`StandardError${status}`]).toBeDefined()
        }
    })

    it('keeps streaming procedures as text/event-stream operations', () => {
        const byId = operationsById(document)
        for (const operationId of STREAMING_OPERATION_IDS) {
            const operation = byId.get(operationId)
            expect(
                operation,
                `${operationId} missing from document`
            ).toBeDefined()
            const success = operation?.responses['200'] as
                { content?: Record<string, unknown> } | undefined
            expect(
                success?.content,
                `${operationId} success response has no content`
            ).toHaveProperty('text/event-stream')
        }
    })

    it('honours zod schema examples through the converter', () => {
        // No composed-contract schema carries examples today; this proves the
        // mechanism the document relies on (zod `.meta({examples})` flows
        // into JSON Schema), so the first contract that declares examples
        // gets them described instead of silently dropped.
        const converter = new ZodToJsonSchemaConverter()
        const [jsonSchema] = converter.convert(
            z.object({
                slug: z.string().meta({ examples: ['acme'] }),
            }),
            'output'
        )
        expect(JSON.stringify(jsonSchema)).toContain('"examples":["acme"]')
    })
})

describe('the checked-in snapshot artifact', () => {
    const artifactPath = path.join(import.meta.dirname, 'snapshot-v1.json')

    function readArtifact(): OpenApiSnapshotArtifact {
        return JSON.parse(
            readFileSync(artifactPath, 'utf8')
        ) as OpenApiSnapshotArtifact
    }

    it('matches a fresh generation (content and canonical hash)', () => {
        const artifact = readArtifact()
        expect(artifact.version).toBe(OPENAPI_SNAPSHOT_VERSION)
        expect(artifact.openapiVersion).toBe('3.1.0')
        expect(artifact.document).toEqual(document)
        expect(artifact.contentHash).toBe(contentHashOf(document))
        expect(artifact.contentHash).toBe(contentHashOf(artifact.document))
    })

    it('records the operation count and exclusions it was built with', () => {
        const artifact = readArtifact()
        const fresh = buildSnapshotArtifact(document)
        expect(artifact.operationCount).toBe(fresh.operationCount)
        expect(artifact.operationCount).toBe(
            emittedOperationIds(document).length
        )
        expect(artifact.excludedProcedures).toEqual(fresh.excludedProcedures)
        expect(artifact.generatorVersion).toBe(fresh.generatorVersion)
    })
})
