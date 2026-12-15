import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { checkDrift } from './drift'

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
