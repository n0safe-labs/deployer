import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
    RUNTIME_SERVED_FEATURES,
    runtimeFlagEvaluateInputSchema,
    runtimeProcedureRegistry,
} from '@deployer/runtime-app-contracts'

import {
    RUNTIME_FEATURES,
    RUNTIME_PROCEDURE_FEATURE,
    RUNTIME_PROCEDURE_REGISTRY,
    RUNTIME_PROCEDURE_SCOPE,
} from './constants'
import { checkDrift } from './drift'
import { generateOpenApiDocument } from './openapi'

describe('protocol drift gate', () => {
    it('passes against the checked-in OpenAPI, JSON Schema and vectors', async () => {
        const result = await checkDrift()
        expect(result.issues).toEqual([])
        expect(result.ok).toBe(true)
    })

    it('reports missing artifacts and missing vector coverage in an empty root', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'runtime-drift-spec-'))
        try {
            const result = await checkDrift(dir)
            expect(result.ok).toBe(false)
            const codes = new Set(result.issues.map((issue) => issue.code))
            expect(codes.has('missing-artifact')).toBe(true)
            expect(codes.has('missing-vector-category')).toBe(true)
            expect(codes.has('missing-error-code')).toBe(true)
        } finally {
            rmSync(dir, { recursive: true, force: true })
        }
    })
})

describe('protocol constants and registry drift', () => {
    it('derives the feature vocabulary from the served feature tuple', () => {
        expect(RUNTIME_FEATURES).toEqual(RUNTIME_SERVED_FEATURES)
    })

    it('keeps RUNTIME_PROCEDURE_FEATURE and RUNTIME_PROCEDURE_SCOPE equal to the registry', () => {
        expect(RUNTIME_PROCEDURE_REGISTRY).toBe(runtimeProcedureRegistry)
        expect(Object.keys(RUNTIME_PROCEDURE_FEATURE).sort()).toEqual(
            RUNTIME_PROCEDURE_REGISTRY.map((entry) => entry.id).sort()
        )
        expect(Object.keys(RUNTIME_PROCEDURE_SCOPE).sort()).toEqual(
            RUNTIME_PROCEDURE_REGISTRY.map((entry) => entry.id).sort()
        )
        for (const entry of RUNTIME_PROCEDURE_REGISTRY) {
            expect(RUNTIME_PROCEDURE_FEATURE[entry.id]).toBe(entry.feature)
            expect(RUNTIME_PROCEDURE_SCOPE[entry.id]).toBe(entry.scope)
        }
    })

    it('covers every runtime OpenAPI path with a registry definition', async () => {
        const doc = (await generateOpenApiDocument()) as Record<string, any>
        const registryPaths = new Set<string>(
            RUNTIME_PROCEDURE_REGISTRY.map((entry) => entry.path)
        )
        for (const path of Object.keys(doc.paths)) {
            expect(path.startsWith('/api/v1/')).toBe(true)
            expect(registryPaths.has(path.slice(4))).toBe(true)
        }
    })

    it('keeps the shared flag evaluate schema exported for protocol consumers', () => {
        expect(
            runtimeFlagEvaluateInputSchema.safeParse({
                key: 'checkout.new',
                fallback: false,
            }).success
        ).toBe(true)
    })
})
