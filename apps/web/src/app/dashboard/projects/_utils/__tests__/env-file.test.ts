import { describe, expect, it } from 'vitest'

import {
    isLikelySecretKey,
    mergeEnvEntries,
    parseEnvFile,
    serializeEnvFile,
} from '../env-file'

describe('parseEnvFile', () => {
    it('parses assignments, comments, export and quoted values', () => {
        const parsed = parseEnvFile(`
# a comment
DATABASE_URL=postgres://localhost/db
export TOKEN="a b"
PLAIN='x=y'
EMPTY=
`)
        expect(parsed.errors).toEqual([])
        expect(parsed.duplicates).toEqual([])
        expect(parsed.entries).toEqual([
            { key: 'DATABASE_URL', value: 'postgres://localhost/db' },
            { key: 'TOKEN', value: 'a b' },
            { key: 'PLAIN', value: 'x=y' },
            { key: 'EMPTY', value: '' },
        ])
    })

    it('reports unusable lines and duplicate keys without dropping the file', () => {
        const parsed = parseEnvFile('NOPE\n9LIVES=x\nOK=1\nOK=2')
        expect(parsed.errors).toEqual(['NOPE', '9LIVES=x'])
        expect(parsed.duplicates).toEqual(['OK'])
        expect(parsed.entries).toEqual([
            { key: 'OK', value: '1' },
            { key: 'OK', value: '2' },
        ])
    })
})

describe('mergeEnvEntries', () => {
    it('counts added, changed and unchanged entries and keeps order', () => {
        const result = mergeEnvEntries(
            [
                { key: 'A', value: '1' },
                { key: 'B', value: '2' },
            ],
            [
                { key: 'B', value: 'changed' },
                { key: 'C', value: '3' },
                { key: 'A', value: '1' },
            ]
        )
        expect(result).toEqual({
            next: [
                { key: 'A', value: '1' },
                { key: 'B', value: 'changed' },
                { key: 'C', value: '3' },
            ],
            added: 1,
            changed: 1,
            unchanged: 1,
        })
    })
})

describe('serializeEnvFile', () => {
    it('round-trips the values it produces', () => {
        const entries = [
            { key: 'A', value: 'plain' },
            { key: 'B', value: 'has space' },
            { key: 'C', value: 'quote"and\\slash' },
            { key: 'D', value: 'line\nbreak' },
            { key: '', value: 'ignored' },
        ]
        const text = serializeEnvFile(entries)
        expect(text.split('\n').at(-1)).toBe('D="line\\nbreak"')
        expect(parseEnvFile(text).entries).toEqual(entries.slice(0, 4))
    })
})

describe('isLikelySecretKey', () => {
    it('flags secret-shaped names only', () => {
        expect(isLikelySecretKey('GITHUB_TOKEN')).toBe(true)
        expect(isLikelySecretKey('db_password')).toBe(true)
        expect(isLikelySecretKey('API_KEY')).toBe(true)
        expect(isLikelySecretKey('PORT')).toBe(false)
        expect(isLikelySecretKey('DATABASE_URL')).toBe(false)
    })
})
