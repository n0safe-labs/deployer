import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
    compareArtifacts,
    canonicalize,
    canonicalJson,
} from '../runtime-protocol'
import {
    CATEGORIES,
    PROCEDURES,
    SseParser,
    validateVectorsOffline,
    type LoadedVector,
    type SseFrame,
} from '../runtime-conformance'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const OPENAPI_PATH = join(ROOT, 'protocol/openapi/runtime-v1.json')
const SCHEMA_DIR = join(ROOT, 'protocol/schema')
const VECTORS_DIR = join(ROOT, 'protocol/vectors')

const EXPECTED_PATHS = [
    ['/v1/meta', 'get'],
    ['/v1/meta/whoami', 'get'],
    ['/v1/discovery/services/{name}', 'get'],
    ['/v1/discovery/services', 'get'],
    ['/v1/logs', 'get'],
    ['/v1/logs/stream', 'get'],
    ['/v1/metrics', 'get'],
    ['/v1/config', 'get'],
    ['/v1/flags', 'get'],
    ['/v1/jobs', 'get'],
    ['/v1/jobs', 'post'],
    ['/v1/jobs/{id}', 'get'],
    ['/v1/jobs/{id}/runs', 'get'],
] as const

const EXPECTED_SCHEMAS = [
    'runtime-info.schema.json',
    'runtime-whoami.schema.json',
    'runtime-service.schema.json',
    'runtime-service-name.schema.json',
    'runtime-log-line.schema.json',
    'runtime-log-level.schema.json',
    'runtime-log-stream.schema.json',
    'runtime-logs-page.schema.json',
    'runtime-logs-query.schema.json',
    'runtime-logs-stream-query.schema.json',
    'runtime-container-metrics.schema.json',
    'runtime-metrics-snapshot.schema.json',
    'runtime-feature.schema.json',
    'runtime-protocol-version.schema.json',
    'runtime-discovery-services.schema.json',
    'runtime-config-snapshot.schema.json',
    'runtime-flags-evaluations.schema.json',
    'runtime-job-schedule.schema.json',
    'runtime-job-run.schema.json',
    'runtime-jobs-list.schema.json',
    'runtime-job-runs.schema.json',
    'standard-error-payload.schema.json',
]

function parseChunks(chunks: readonly string[]): SseFrame[] {
    const parser = new SseParser()
    const frames: SseFrame[] = []
    for (const chunk of chunks) frames.push(...parser.push(chunk))
    frames.push(...parser.end())
    return frames
}

describe('runtime protocol artifacts', () => {
    it('is an OpenAPI 3.1.0 document with all eleven GET procedures', () => {
        const document = JSON.parse(
            readFileSync(OPENAPI_PATH, 'utf8')
        ) as Record<string, any>

        expect(document.openapi).toBe('3.1.0')
        expect(document.info).toMatchObject({
            title: 'Deployer runtime',
            version: '1',
        })
        for (const [path, method] of EXPECTED_PATHS) {
            expect(
                document.paths?.[path]?.[method],
                `${method} ${path}`
            ).toBeDefined()
        }
    })

    it('contains a parseable schema bundle with the expected wire schemas', () => {
        const names = readdirSync(SCHEMA_DIR)
            .filter((name) => name.endsWith('.json'))
            .sort()
        const schemas = new Map<string, Record<string, any>>()
        for (const name of names) {
            const parsed = JSON.parse(
                readFileSync(join(SCHEMA_DIR, name), 'utf8')
            ) as Record<string, any>
            expect(parsed.$schema).toBe(
                'https://json-schema.org/draft/2020-12/schema'
            )
            schemas.set(name, parsed)
        }
        for (const name of EXPECTED_SCHEMAS) {
            expect(schemas.has(name), name).toBe(true)
        }
        expect(schemas.get('runtime-info.schema.json')?.required).toEqual(
            expect.arrayContaining([
                'protocolVersion',
                'minProtocolVersion',
                'maxProtocolVersion',
                'features',
            ])
        )
        expect(
            schemas.get('runtime-discovery-services.schema.json')?.properties
                ?.services?.items?.required
        ).toEqual(
            expect.arrayContaining([
                'name',
                'endpoint',
                'healthy',
                'replicas',
                'deploymentId',
            ])
        )
        expect(
            schemas.get('runtime-config-snapshot.schema.json')?.required
        ).toEqual(
            expect.arrayContaining([
                'deploymentId',
                'serviceId',
                'projectId',
                'environment',
                'environmentId',
                'environmentName',
                'environmentKind',
                'variables',
                'generatedAt',
            ])
        )
        expect(
            schemas.get('runtime-flags-evaluations.schema.json')?.required
        ).toEqual(expect.arrayContaining(['evaluations', 'generatedAt']))
        expect(
            schemas.get('runtime-job-schedule.schema.json')?.required
        ).toEqual(
            expect.arrayContaining([
                'id',
                'serviceId',
                'name',
                'kind',
                'expression',
                'overlap',
                'steps',
                'missedRunPolicy',
            ])
        )
        expect(schemas.get('runtime-job-run.schema.json')?.required).toEqual(
            expect.arrayContaining([
                'id',
                'scheduleId',
                'status',
                'trigger',
                'attempt',
                'hasLogs',
            ])
        )
        expect(
            schemas.get('standard-error-payload.schema.json')?.required
        ).toEqual(
            expect.arrayContaining([
                'statusCode',
                'code',
                'message',
                'orpcCode',
            ])
        )
    })

    it('has valid unique vectors covering every procedure and category', () => {
        const files = readdirSync(VECTORS_DIR)
            .filter((name) => name.endsWith('.json'))
            .sort()
        const vectors: LoadedVector[] = files.map((file) => ({
            file,
            data: JSON.parse(
                readFileSync(join(VECTORS_DIR, file), 'utf8')
            ) as unknown,
        }))
        const openApi = JSON.parse(
            readFileSync(OPENAPI_PATH, 'utf8')
        ) as Record<string, any>
        const schemaNames = new Set(
            readdirSync(SCHEMA_DIR).filter((name) => name.endsWith('.json'))
        )

        const names = vectors.map(
            (vector) => (vector.data as Record<string, unknown>).name
        )
        expect(new Set(names).size).toBe(names.length)
        const procedures = new Set(
            vectors.map(
                (vector) => (vector.data as Record<string, unknown>).procedure
            )
        )
        for (const procedure of Object.keys(PROCEDURES)) {
            expect(procedures.has(procedure), procedure).toBe(true)
        }
        const categories = new Set(
            vectors.map(
                (vector) => (vector.data as Record<string, unknown>).category
            )
        )
        for (const category of CATEGORIES) {
            expect(categories.has(category), category).toBe(true)
        }
        expect(validateVectorsOffline(vectors, openApi, schemaNames)).toEqual(
            []
        )
    })
})

describe('protocol check gate comparison', () => {
    it('reports missing, extra, and modified artifacts with a first diff', () => {
        const expected = {
            'openapi/runtime-v1.json': '{\n  "a": 1\n}\n',
            'schema/runtime-info.schema.json': '{\n  "b": 2\n}\n',
        }
        expect(compareArtifacts(expected, { ...expected })).toEqual([])

        const diffs = compareArtifacts(expected, {
            'openapi/runtime-v1.json': '{\n  "a": 9\n}\n',
            'schema/extra.schema.json': '{}\n',
        })
        expect(diffs.map((diff) => [diff.path, diff.kind])).toEqual([
            ['openapi/runtime-v1.json', 'mismatch'],
            ['schema/extra.schema.json', 'extra'],
            ['schema/runtime-info.schema.json', 'missing'],
        ])
        expect(diffs[0]?.detail).toContain('line 2')
        expect(diffs[0]?.detail).toContain('1')
        expect(diffs[0]?.detail).toContain('9')
        expect(diffs[0]?.patch).toContain(
            '--- expected/openapi/runtime-v1.json'
        )
        expect(diffs[0]?.patch).toContain('+++ actual/openapi/runtime-v1.json')
        expect(diffs[0]?.patch).toContain('-  "a": 1')
        expect(diffs[0]?.patch).toContain('+  "a": 9')
        expect(diffs[1]?.patch).toBeUndefined()
        expect(diffs[2]?.patch).toBeUndefined()
    })

    it('bounds long and wide mismatch patches with a truncation marker', () => {
        const expectedLines = Array.from(
            { length: 200 },
            (_, index) => `line ${String(index)}`
        )
        const actualLines = expectedLines.map((line, index) =>
            index % 5 === 0 ? `${line} changed` : line
        )
        const lineDiffs = compareArtifacts(
            { 'schema/long.json': `${expectedLines.join('\n')}\n` },
            { 'schema/long.json': `${actualLines.join('\n')}\n` }
        )
        expect(lineDiffs[0]?.detail).toContain('line 1')
        expect(lineDiffs[0]?.patch).toContain('--- expected/schema/long.json')
        expect(lineDiffs[0]?.patch).toContain('truncated')
        expect(lineDiffs[0]?.patch?.split('\n').length).toBeLessThanOrEqual(42)

        const wideExpected = `{\n  "value": "${'a'.repeat(5000)}"\n}\n`
        const wideActual = `{\n  "value": "${'b'.repeat(5000)}"\n}\n`
        const wideDiffs = compareArtifacts(
            { 'schema/wide.json': wideExpected },
            { 'schema/wide.json': wideActual }
        )
        expect(wideDiffs[0]?.detail).toContain('line 2')
        expect(wideDiffs[0]?.patch).toContain('truncated')
        expect(wideDiffs[0]?.patch?.length).toBeLessThanOrEqual(4100)
    })
})

describe('canonical JSON output', () => {
    it('sorts object keys recursively while preserving array order', () => {
        const first = canonicalJson({ b: 1, a: { d: 4, c: [{ f: 6, e: 5 }] } })
        const second = canonicalJson({ a: { c: [{ e: 5, f: 6 }], d: 4 }, b: 1 })

        expect(first).toBe(second)
        expect(first).toBe(
            '{\n  "a": {\n    "c": [\n      {\n        "e": 5,\n        "f": 6\n      }\n    ],\n    "d": 4\n  },\n  "b": 1\n}\n'
        )
        expect(canonicalize({ z: 1, a: [{ y: 2, x: 1 }] })).toEqual({
            a: [{ x: 1, y: 2 }],
            z: 1,
        })
    })
})

describe('SSE parser', () => {
    it('handles split chunks, CRLF, multi-line data, comments, and metadata', () => {
        expect(
            parseChunks([':', ' \n', '\nda', 'ta: {"a":', '1}\n', '\n'])
        ).toEqual([
            { kind: 'comment', comment: '' },
            { kind: 'event', event: 'message', data: '{"a":1}' },
        ])

        expect(parseChunks(['event: close\r', '\n\r\n'])).toEqual([
            { kind: 'event', event: 'close', data: '' },
        ])

        expect(parseChunks(['data: line1\ndata: line2\n', '\n'])).toEqual([
            { kind: 'event', event: 'message', data: 'line1\nline2' },
        ])

        expect(parseChunks([': heartbeat\n\n'])).toEqual([
            { kind: 'comment', comment: 'heartbeat' },
        ])
    })

    it('parses error events plus id and retry fields', () => {
        expect(
            parseChunks([
                'event: error\ndata: {"code":"INTERNAL_SERVER_ERROR"}\n\n',
            ])
        ).toEqual([
            {
                kind: 'event',
                event: 'error',
                data: '{"code":"INTERNAL_SERVER_ERROR"}',
            },
        ])

        expect(parseChunks(['id: 42\nretry: 1500\ndata: hi\n\n'])).toEqual([
            {
                kind: 'event',
                event: 'message',
                data: 'hi',
                id: '42',
                retry: 1500,
            },
        ])
    })
})
