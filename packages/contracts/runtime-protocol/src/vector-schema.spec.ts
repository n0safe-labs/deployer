import { describe, expect, it } from 'vitest'

import { REQUIRED_VECTOR_CATEGORIES, RUNTIME_ERROR_CODES } from './constants'
import { matchesHeaders, matchesJsonSubset, matchesSseFrames } from './match'
import { DEFAULT_VECTORS_DIR, loadVectors } from './runner'
import { parseSse } from './sse'
import { validateVector } from './vector-schema'

describe('checked-in conformance vectors', () => {
    it('load and validate with all categories, unique names and every taxonomy code', () => {
        const loaded = loadVectors(DEFAULT_VECTORS_DIR)
        expect(loaded.ok).toBe(true)
        if (!loaded.ok) return
        expect(loaded.vectors.length).toBeGreaterThanOrEqual(40)
        const names = loaded.vectors.map((entry) => entry.vector.name)
        expect(new Set(names).size).toBe(names.length)
        const categories = new Set(
            loaded.vectors.map((entry) => entry.vector.category)
        )
        for (const category of REQUIRED_VECTOR_CATEGORIES) {
            expect(categories.has(category), category).toBe(true)
        }
        const codes = new Set(
            loaded.vectors
                .map((entry) => entry.vector.expect.errorCode)
                .filter((code): code is string => code !== undefined)
        )
        for (const code of RUNTIME_ERROR_CODES) {
            expect(codes.has(code), code).toBe(true)
        }
        for (const entry of loaded.vectors) {
            expect(entry.vector.request.path.startsWith('/api/v1/')).toBe(true)
            for (const name of Object.keys(entry.vector.request.headers)) {
                expect(name).toBe(name.toLowerCase())
            }
        }
    })

    it('rejects unknown categories and schema fields with typed issues', () => {
        const base = {
            name: 'x',
            category: 'unary',
            request: {
                method: 'GET',
                path: '/api/v1/x',
                headers: {},
            },
            expect: { status: 200 },
        }
        expect(validateVector(base).ok).toBe(true)
        const unknownCategory = validateVector({
            ...base,
            category: 'unknown',
        })
        expect(unknownCategory.ok).toBe(false)
        if (!unknownCategory.ok) {
            expect(unknownCategory.issues[0]?.code).toBe(
                'invalid-vector-schema'
            )
            expect(unknownCategory.issues[0]?.path).toContain('category')
        }
        const extraField = validateVector({ ...base, extra: true })
        expect(extraField.ok).toBe(false)
        if (!extraField.ok) {
            expect(
                extraField.issues.some(
                    (issue) => issue.path === '' || issue.path === '(root)'
                )
            ).toBe(true)
        }
        const extraRequestField = validateVector({
            ...base,
            request: { ...base.request, timeout: 5 },
        })
        expect(extraRequestField.ok).toBe(false)
        const badRepeat = validateVector({
            ...base,
            request: {
                ...base.request,
                method: 'POST',
                body: { repeat: { char: 'é', bytes: 3 } },
            },
        })
        expect(badRepeat.ok).toBe(false)
        const badHeaderName = validateVector({
            ...base,
            request: { ...base.request, headers: { 'X-Bad': '1' } },
        })
        expect(badHeaderName.ok).toBe(false)
        expect(
            validateVector({
                ...base,
                request: { ...base.request, socket: 'missing' },
                expect: { status: 0, errorCode: 'ENOENT' },
                requires: 'none',
            }).ok
        ).toBe(true)
    })
})

describe('vector matching semantics', () => {
    it('matches JSON objects as subsets and arrays exactly', () => {
        expect(
            matchesJsonSubset(
                { a: { b: 1 }, list: [1, { c: 'x' }] },
                { a: { b: 1, extra: true }, list: [1, { c: 'x' }], more: 2 }
            )
        ).toBe(true)
        expect(matchesJsonSubset([1, 2], [1, 2, 3])).toBe(false)
        expect(matchesJsonSubset({ a: 1 }, { a: 2 })).toBe(false)
        expect(matchesJsonSubset('héllo 😀', 'héllo 😀')).toBe(true)
        expect(matchesJsonSubset('a\u0000b', 'a\u0000b')).toBe(true)
    })

    it('matches headers case-insensitively with exact or prefix values', () => {
        expect(
            matchesHeaders(
                { 'content-type': 'application/json' },
                { 'Content-Type': 'application/json' }
            )
        ).toEqual({ ok: true })
        expect(
            matchesHeaders(
                { 'content-type': 'text/event-stream*' },
                { 'content-type': 'text/event-stream' }
            )
        ).toEqual({ ok: true })
        expect(
            matchesHeaders({ 'x-version': '1' }, { 'x-version': '2' }).ok
        ).toBe(false)
        expect(matchesHeaders({ 'x-missing': '1' }, {}).ok).toBe(false)
    })

    it('matches SSE frames by event/id/data subset', () => {
        const parsed = parseSse(
            'event: message\nid: cur_1\ndata: {"id":"cur_1","text":"hi"}\n\n' +
                'event: close\n\n'
        )
        expect(
            matchesSseFrames(
                [
                    {
                        event: 'message',
                        id: 'cur_1',
                        data: { text: 'hi' },
                    },
                    { event: 'close' },
                ],
                parsed.frames
            )
        ).toEqual({ ok: true })
        expect(matchesSseFrames([{ event: 'close' }], parsed.frames).ok).toBe(
            false
        )
        expect(
            matchesSseFrames(
                [
                    { event: 'message', id: 'cur_2', data: { text: 'hi' } },
                    { event: 'close' },
                ],
                parsed.frames
            ).ok
        ).toBe(false)
    })
})
