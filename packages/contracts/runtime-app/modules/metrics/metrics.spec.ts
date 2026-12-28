import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import { runtimeMetricsContract } from './index'
import {
    runtimeContainerMetricsSchema,
    runtimeMetricsSnapshotSchema,
} from './metrics'

const METRICS_PATH = '/v1/metrics'

const SAMPLE_FIELDS = [
    'containerId',
    'containerName',
    'cpuUsage',
    'memoryUsage',
    'memoryLimit',
    'at',
]

const SAMPLE = {
    containerId: 'container',
    containerName: 'worker.1',
    cpuUsage: 12.34,
    memoryUsage: 52_428_800,
    memoryLimit: 134_217_728,
    at: '2026-01-01T00:00:00.000Z',
}

const document = (await new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
}).generate(runtimeMetricsContract, {
    base: { info: { title: 'Deployer runtime', version: '1' } },
})) as unknown as Record<string, any>

/**
 * Follows exactly one local `$ref`. Component names are an implementation
 * detail, so the assertions never name them.
 */
function dereference(schema: Record<string, any>): Record<string, any> {
    const ref: unknown = schema.$ref
    if (typeof ref !== 'string') {
        return schema
    }

    const name = ref.split('/').pop() ?? ''
    const target = document.components?.schemas?.[name]
    expect(target).toBeDefined()
    return target
}

function operationAt(path: string): Record<string, any> {
    const operation = document.paths?.[path]?.get
    expect(operation).toBeDefined()
    return operation
}

function responseSchema(path: string): Record<string, any> {
    const content = operationAt(path).responses?.['200']?.content
    const schema = content?.['application/json']?.schema
    expect(schema).toBeDefined()
    return dereference(schema)
}

describe('runtime metrics contract', () => {
    it('serves the snapshot on /v1/metrics', () => {
        expect(document.paths?.[METRICS_PATH]?.get).toBeDefined()
    })

    it('never documents a deployment parameter the token already fixes', () => {
        const parameters = operationAt(METRICS_PATH).parameters ?? []

        expect(
            parameters.map((parameter: Record<string, any>) => parameter.name)
        ).not.toContain('deploymentId')
    })

    it('documents the snapshot as containers plus a read time', () => {
        const schema = responseSchema(METRICS_PATH)

        expect(Object.keys(schema.properties).sort()).toEqual([
            'at',
            'containers',
        ])
        expect((schema.required ?? []).sort()).toEqual(['at', 'containers'])
    })

    it('documents every sample field as required', () => {
        const items = dereference(
            responseSchema(METRICS_PATH).properties.containers.items
        )

        expect(Object.keys(items.properties).sort()).toEqual(
            [...SAMPLE_FIELDS].sort()
        )
        expect((items.required ?? []).sort()).toEqual([...SAMPLE_FIELDS].sort())
    })

    it('rejects a negative CPU share or byte count', () => {
        const valid = runtimeContainerMetricsSchema.safeParse(SAMPLE)
        const negativeCpu = runtimeContainerMetricsSchema.safeParse({
            ...SAMPLE,
            cpuUsage: -0.01,
        })
        const negativeMemory = runtimeContainerMetricsSchema.safeParse({
            ...SAMPLE,
            memoryUsage: -1,
        })

        expect(valid.success).toBe(true)
        expect(negativeCpu.success).toBe(false)
        expect(negativeMemory.success).toBe(false)
    })

    it('accepts an empty snapshot when the engine reports nothing', () => {
        const empty = runtimeMetricsSnapshotSchema.safeParse({
            containers: [],
            at: '2026-01-01T00:00:00.000Z',
        })

        expect(empty.success).toBe(true)
    })
})
