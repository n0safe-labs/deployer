import { describe, expect, it } from 'vitest'

import { redactKnownValues, scanLogLines } from '../log-scan'

const SECRETS = [
    { key: 'DATABASE_PASSWORD', value: 'hunter2-correct' },
    { key: 'API_TOKEN', value: 'dk_live_9f3a2b' },
]

describe('redactKnownValues', () => {
    it('replaces a value with a marker that names the key', () => {
        const result = redactKnownValues(
            'connecting with hunter2-correct',
            SECRETS
        )

        expect(result.text).toBe(
            'connecting with [redacted: DATABASE_PASSWORD]'
        )
        expect(result.keys).toEqual(['DATABASE_PASSWORD'])
        expect(result.occurrences).toBe(1)
    })

    it('leaves short values alone: every `1` must not become a marker', () => {
        const result = redactKnownValues('retry 1 in 1s', [
            { key: 'SHORT', value: '1' },
        ])

        expect(result.text).toBe('retry 1 in 1s')
        expect(result.occurrences).toBe(0)
    })

    it('catches the JSON-escaped copy of a value', () => {
        const result = redactKnownValues('payload {"v":"pa\\"ss-word"}', [
            { key: 'ESCAPED', value: 'pa"ss-word' },
        ])

        expect(result.text).toContain('[redacted: ESCAPED]')
        expect(result.text).not.toContain('ss-word')
    })

    it('catches the base64 copy of a value', () => {
        const encoded = btoa('hunter2-correct')
        const result = redactKnownValues(`dump=${encoded}`, SECRETS)

        expect(result.text).toBe('dump=[redacted: DATABASE_PASSWORD]')
    })

    it('counts every occurrence, not lines', () => {
        const result = redactKnownValues(
            'dk_live_9f3a2b then dk_live_9f3a2b',
            SECRETS
        )

        expect(result.occurrences).toBe(2)
    })
})

describe('scanLogLines', () => {
    it('redacts across lines and reports one count for the stream', () => {
        const scan = scanLogLines(
            [
                { id: '1', message: 'boot dk_live_9f3a2b' },
                { id: '2', message: 'nothing here' },
                { id: '3', message: 'retry dk_live_9f3a2b' },
            ],
            SECRETS
        )

        expect(scan.redactions).toBe(2)
        expect(scan.keys).toEqual(['API_TOKEN'])
        expect(scan.lines[0]?.message).toBe('boot [redacted: API_TOKEN]')
        expect(scan.lines[1]?.leakedKeys).toEqual([])
        expect(scan.lines[2]?.leakedKeys).toEqual(['API_TOKEN'])
    })

    it('keeps the line shape so the console can render it unchanged', () => {
        const scan = scanLogLines(
            [{ id: '1', message: 'clean', level: 'info' as const }],
            SECRETS
        )

        expect(scan.lines[0]?.level).toBe('info')
        expect(scan.lines[0]?.message).toBe('clean')
        expect(scan.redactions).toBe(0)
        expect(scan.keys).toEqual([])
    })

    it('is a no-op with no known values', () => {
        const scan = scanLogLines([{ id: '1', message: 'anything' }], [])

        expect(scan.lines[0]?.message).toBe('anything')
        expect(scan.redactions).toBe(0)
    })
})
