import { describe, expect, it } from 'vitest'

import {
    classifyEnvImportItems,
    envImportLooksSecret,
    parseEnvImport,
} from './env-import'

describe('parseEnvImport', () => {
    it('parses export, quotes and plain lines as fixed literals', () => {
        const result = parseEnvImport(
            [
                'API_URL=https://api.example.com',
                'export SESSION_SECRET="change-me"',
                "SINGLE='literal # not a comment'",
                'SPACED =  some value  ',
            ].join('\n')
        )
        expect(result.invalid).toEqual([])
        expect(result.items).toEqual([
            {
                key: 'API_URL',
                value: 'https://api.example.com',
                line: 1,
                quoted: 'none',
            },
            {
                key: 'SESSION_SECRET',
                value: 'change-me',
                line: 2,
                quoted: 'double',
            },
            {
                key: 'SINGLE',
                value: 'literal # not a comment',
                line: 3,
                quoted: 'single',
            },
            { key: 'SPACED', value: 'some value', line: 4, quoted: 'none' },
        ])
    })

    it('decodes double-quote escapes and keeps single quotes literal', () => {
        const result = parseEnvImport(
            ['A="line\\nbreak\\t\\"q\\" \\\\ \\$"', "B='a\\nb'"].join('\n')
        )
        expect(result.items[0]?.value).toBe('line\nbreak\t"q" \\ $')
        expect(result.items[1]?.value).toBe('a\\nb')
    })

    it('reads a multiline double-quoted value and reports its start line', () => {
        const result = parseEnvImport(
            'CERT="-----BEGIN-----\nabc\n-----END-----"\nNEXT=1'
        )
        expect(result.items).toEqual([
            {
                key: 'CERT',
                value: '-----BEGIN-----\nabc\n-----END-----',
                line: 1,
                quoted: 'double',
            },
            { key: 'NEXT', value: '1', line: 4, quoted: 'none' },
        ])
    })

    it('strips a trailing comment after an unquoted value but not a glued #', () => {
        const result = parseEnvImport(
            [
                'A=value # a comment',
                'B=a#b',
                'C=value\t# tab comment',
                'D="q" # ok',
            ].join('\n')
        )
        expect(result.items.map((item) => item.value)).toEqual([
            'value',
            'a#b',
            'value',
            'q',
        ])
        expect(result.invalid).toEqual([])
    })

    it('handles CRLF, a lone CR and a BOM', () => {
        const result = parseEnvImport('\uFEFFA=1\r\nB=2\rC=3\n')
        expect(
            result.items.map((item) => [item.key, item.value, item.line])
        ).toEqual([
            ['A', '1', 1],
            ['B', '2', 2],
            ['C', '3', 3],
        ])
    })

    it('accepts empty values in every spelling', () => {
        const result = parseEnvImport(
            ['A=', 'B=""', "C=''", 'D= # only a comment'].join('\n')
        )
        expect(result.items.map((item) => item.value)).toEqual(['', '', '', ''])
        expect(result.invalid).toEqual([])
    })

    it('skips blank lines and comment lines', () => {
        const result = parseEnvImport('\n  \n# comment\n   # indented\nA=1\n')
        expect(result.items).toHaveLength(1)
        expect(result.invalid).toEqual([])
    })

    it('refuses lines with no =, an empty key and an invalid key, with line numbers', () => {
        const result = parseEnvImport(
            ['NOEQUALS', '=value', 'BAD-KEY=1', '9LIVES=1', 'OK=1'].join('\n')
        )
        expect(result.items.map((item) => item.key)).toEqual(['OK'])
        expect(result.invalid).toEqual([
            {
                line: 1,
                text: 'NOEQUALS',
                reason: 'Missing "=" between key and value',
            },
            {
                line: 2,
                text: '=value',
                reason: 'Missing "=" between key and value',
            },
            {
                line: 3,
                text: 'BAD-KEY=1',
                reason: '"BAD-KEY" is not a valid key',
            },
            {
                line: 4,
                text: '9LIVES=1',
                reason: '"9LIVES" is not a valid key',
            },
        ])
    })

    it('refuses unterminated quotes and text after a closing quote', () => {
        const unterminated = parseEnvImport('A="never closed\nstill open')
        expect(unterminated.items).toEqual([])
        expect(unterminated.invalid).toEqual([
            {
                line: 1,
                text: 'A="never closed',
                reason: 'Unterminated double-quoted value',
            },
        ])

        const single = parseEnvImport(
            ["B='never", 'C="ok" trailing', 'E=1'].join('\n')
        )
        expect(single.items.map((item) => item.key)).toEqual(['E'])
        expect(single.invalid).toEqual([
            {
                line: 1,
                text: "B='never",
                reason: 'Unterminated single-quoted value',
            },
            {
                line: 2,
                text: 'C="ok" trailing',
                reason: 'Unexpected text after the closing quote',
            },
        ])
    })

    it('last duplicate wins and the key is reported once', () => {
        const result = parseEnvImport('A=1\nB=2\nA=3\nA=4\nB=5')
        expect(result.duplicates).toEqual(['A', 'B'])
        expect(result.items).toEqual([
            { key: 'A', value: '4', line: 4, quoted: 'none' },
            { key: 'B', value: '5', line: 5, quoted: 'none' },
        ])
    })

    it('never treats a ${ … } in a value as a template', () => {
        const [item] = parseEnvImport('PROXY_URL=http://${HOST}:8080').items
        expect(item?.value).toBe('http://${HOST}:8080')
    })
})

describe('classifyEnvImportItems', () => {
    const parsed = parseEnvImport(
        [
            'NEW=1',
            'SAME=x',
            'DIFF=y',
            'SECRET_TOKEN=plain',
            'MASKED_TOKEN=***',
            'DYN=lit',
        ].join('\n')
    ).items

    it('compares plaintext server-side without carrying stored values out', () => {
        const classified = classifyEnvImportItems(
            parsed,
            [
                { key: 'SAME', value: 'x', isSecret: false },
                {
                    key: 'DIFF',
                    value: 'old',
                    isSecret: false,
                    serviceId: 'svc-1',
                    id: 'row-diff',
                },
                { key: 'SECRET_TOKEN', value: 'plain', isSecret: true },
                { key: 'MASKED_TOKEN', value: 'real-secret', isSecret: true },
                {
                    key: 'DYN',
                    value: '',
                    isSecret: false,
                    isDynamic: true,
                    template: '${X}',
                },
            ],
            { storedValuesArePlaintext: true }
        )
        expect(classified.map((item) => [item.key, item.state])).toEqual([
            ['NEW', 'new'],
            ['SAME', 'unchanged'],
            ['DIFF', 'changed'],
            ['SECRET_TOKEN', 'unchanged'],
            ['MASKED_TOKEN', 'changed'],
            ['DYN', 'changed'],
        ])
        expect(classified[2]).toMatchObject({
            existingId: 'row-diff',
            existingScope: 'service',
            isSecret: false,
        })
        expect(classified[3]?.isSecret).toBe(true)
    })

    it('client-side: a masked stored secret proves unchanged only for a mask', () => {
        const classified = classifyEnvImportItems(parsed, [
            { key: 'SECRET_TOKEN', value: '', isSecret: true },
            { key: 'MASKED_TOKEN', value: '', isSecret: true },
        ])
        expect(
            classified.find((item) => item.key === 'SECRET_TOKEN')?.state
        ).toBe('changed')
        expect(
            classified.find((item) => item.key === 'MASKED_TOKEN')?.state
        ).toBe('unchanged')
    })

    it('never downgrades a stored secret flag', () => {
        const [item] = classifyEnvImportItems(parseEnvImport('PLAIN=x').items, [
            { key: 'PLAIN', value: 'y', isSecret: true },
        ])
        expect(item?.isSecret).toBe(true)
        expect(envImportLooksSecret('API_KEY')).toBe(true)
        expect(envImportLooksSecret('API_URL')).toBe(false)
    })
})
