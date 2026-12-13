import { describe, expect, it } from 'vitest'

import { toBind, toCsv, type ExportableRecord } from '../models/export-format'
import {
    detectFormat,
    parseCsv,
    parseImport,
    parseProxied,
    parseTtl,
} from './import-parse'

const ZONE = 'example.com'

function reasons(text: string): string[] {
    return parseImport(text, ZONE).rows.map((row) =>
        row.status === 'invalid' ? row.reason : row.status
    )
}

describe('detectFormat', () => {
    it('reads a header with type and content as CSV', () => {
        expect(
            detectFormat('type,name,content,ttl,proxied\nA,@,1.2.3.4,,')
        ).toBe('csv')
        expect(detectFormat('Type,Name,Content')).toBe('csv')
    })

    it('reads a first line that starts with a record type and commas as CSV', () => {
        expect(detectFormat('A,www,203.0.113.10')).toBe('csv')
    })

    it('reads zone-file lines, directives and comments first as a zone file', () => {
        expect(detectFormat('www IN A 203.0.113.10')).toBe('bind')
        expect(detectFormat('; a comment\n$ORIGIN example.com.\n')).toBe('bind')
        expect(detectFormat('example.com. IN TXT "a,b"')).toBe('bind')
        expect(detectFormat('')).toBe('bind')
    })
})

describe('parseTtl and parseProxied', () => {
    it('treats empty, auto and 1 as automatic and checks the range', () => {
        expect(parseTtl('')).toEqual({ ok: true, ttl: 1 })
        expect(parseTtl('AUTO')).toEqual({ ok: true, ttl: 1 })
        expect(parseTtl('300')).toEqual({ ok: true, ttl: 300 })
        expect(parseTtl('59').ok).toBe(false)
        expect(parseTtl('86401').ok).toBe(false)
        expect(parseTtl('1h').ok).toBe(false)
    })

    it('reads true and false words and refuses the rest', () => {
        expect(parseProxied('TRUE')).toEqual({ ok: true, proxied: true })
        expect(parseProxied('yes')).toEqual({ ok: true, proxied: true })
        expect(parseProxied('')).toEqual({ ok: true, proxied: false })
        expect(parseProxied('0')).toEqual({ ok: true, proxied: false })
        expect(parseProxied('maybe').ok).toBe(false)
    })
})

describe('CSV', () => {
    it('reads columns by header name, with @ as the zone and auto as automatic', () => {
        const { format, rows } = parseImport(
            'type,name,content,ttl,proxied\nA,@,203.0.113.10,300,false\nCNAME,www,example.com,auto,true\n',
            ZONE
        )
        expect(format).toBe('csv')
        expect(rows).toEqual([
            {
                status: 'ok',
                line: 2,
                type: 'A',
                name: 'example.com',
                content: '203.0.113.10',
                ttl: 300,
                proxied: false,
                note: undefined,
            },
            {
                status: 'ok',
                line: 3,
                type: 'CNAME',
                name: 'www.example.com',
                content: 'example.com',
                ttl: 1,
                proxied: true,
                note: undefined,
            },
        ])
    })

    it('keeps commas and quotes inside a quoted TXT value', () => {
        const { rows } = parseImport(
            'type,name,content,ttl,proxied\nTXT,@,"k=1, ""x""",,\n',
            ZONE
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            status: 'ok',
            type: 'TXT',
            name: 'example.com',
            content: 'k=1, "x"',
            ttl: 1,
            proxied: null,
        })
    })

    it('reads five columns in order when there is no header', () => {
        const { rows } = parseImport('A,www,203.0.113.10', ZONE)
        expect(rows[0]).toMatchObject({
            status: 'ok',
            line: 1,
            name: 'www.example.com',
            ttl: 1,
            proxied: false,
        })
    })

    it('keeps a name that already ends with the zone, and refuses an absolute name outside it', () => {
        const { rows } = parseImport(
            'type,name,content\nA,shop.example.com,203.0.113.10\nA,shop.other.org.,203.0.113.10\n',
            ZONE
        )
        expect(rows[0]).toMatchObject({
            status: 'ok',
            name: 'shop.example.com',
        })
        expect(rows[1]).toMatchObject({
            status: 'invalid',
            reason: 'shop.other.org is not inside example.com',
        })
    })

    it('says why each bad line is bad, line by line', () => {
        expect(
            reasons(
                'type,name,content,ttl,proxied\nA,www,nope,,\nA,www,203.0.113.10,5,\nA,www,203.0.113.10,,maybe\nTXT,@,hi,,true\nFOO,www,x,,\nA,www\n'
            )
        ).toEqual([
            'An A record takes an IPv4 address, such as 203.0.113.10',
            '“5” is not a TTL. Use auto, or 60 to 86400 seconds',
            '“maybe” is not true or false for the proxied column',
            'A TXT record cannot be proxied',
            '“FOO” is not a record type this platform knows',
            'Needs at least type, name and content',
        ])
    })

    it('lists MX, SRV and CAA lines as managed elsewhere instead of dropping them', () => {
        const { rows } = parseImport(
            'type,name,content\nMX,@,10 mail.example.com\nCAA,@,0 issue "ca.example"\n',
            ZONE
        )
        expect(rows).toEqual([
            {
                status: 'managed',
                line: 2,
                type: 'MX',
                name: 'example.com',
                content: '10 mail.example.com',
            },
            {
                status: 'managed',
                line: 3,
                type: 'CAA',
                name: 'example.com',
                content: '0 issue "ca.example"',
            },
        ])
    })

    it('marks a broken quote on its own line', () => {
        const rows = parseCsv('A,www,"1.2.3.4\n')
        expect(rows[0]?.error).toBe('A quoted value is never closed')
        expect(parseCsv('A,w"w,1.2.3.4')[0]?.error).toBe(
            'A quote in the middle of a value. Wrap the whole value in quotes'
        )
    })

    it('skips blank lines and # comments but keeps physical line numbers', () => {
        const { rows } = parseImport(
            'type,name,content\n\n# note\nA,www,203.0.113.10\n',
            ZONE
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ status: 'ok', line: 4 })
    })

    it('makes a proxied record automatic and says so', () => {
        const { rows } = parseImport(
            'type,name,content,ttl,proxied\nA,www,203.0.113.10,300,true\n',
            ZONE
        )
        expect(rows[0]).toMatchObject({
            status: 'ok',
            ttl: 1,
            proxied: true,
            note: 'A proxied record uses an automatic TTL',
        })
    })
})

describe('zone file', () => {
    it('reads names, TTLs, the IN class, $TTL and the proxied comment', () => {
        const { format, rows } = parseImport(
            [
                '$ORIGIN example.com.',
                '$TTL 3600',
                '@ IN A 203.0.113.10',
                'www 300 IN CNAME @',
                'api.example.com. IN AAAA 2001:db8::1 ; proxied',
            ].join('\n'),
            ZONE
        )
        expect(format).toBe('bind')
        expect(rows).toEqual([
            {
                status: 'ok',
                line: 3,
                type: 'A',
                name: 'example.com',
                content: '203.0.113.10',
                ttl: 3600,
                proxied: false,
                note: undefined,
            },
            {
                status: 'ok',
                line: 4,
                type: 'CNAME',
                name: 'www.example.com',
                content: 'example.com',
                ttl: 300,
                proxied: false,
                note: undefined,
            },
            {
                status: 'ok',
                line: 5,
                type: 'AAAA',
                name: 'api.example.com',
                content: '2001:db8::1',
                ttl: 1,
                proxied: true,
                note: 'A proxied record uses an automatic TTL',
            },
        ])
    })

    it('joins quoted TXT pieces and keeps escaped quotes and semicolons inside the quotes', () => {
        const { rows } = parseImport(
            [
                'txt.example.com. IN TXT "v=spf1 " "include:x ~all"',
                'q IN TXT "say \\"hi\\" ; not a comment" ; a comment',
            ].join('\n'),
            ZONE
        )
        expect(rows[0]).toMatchObject({
            status: 'ok',
            name: 'txt.example.com',
            content: 'v=spf1 include:x ~all',
        })
        expect(rows[1]).toMatchObject({
            status: 'ok',
            name: 'q.example.com',
            content: 'say "hi" ; not a comment',
        })
    })

    it('wants TXT text in quotes unless it is one word', () => {
        expect(reasons('t IN TXT hello world')).toEqual([
            'Put the text of a TXT record in double quotes',
        ])
        expect(parseImport('t IN TXT hello', ZONE).rows[0]).toMatchObject({
            status: 'ok',
            content: 'hello',
        })
    })

    it('reads a bare CNAME target as inside the zone and demands a dot for an outside one', () => {
        const { rows } = parseImport(
            [
                'a IN CNAME target',
                'b IN CNAME cdn.net',
                'c IN CNAME cdn.net.',
            ].join('\n'),
            ZONE
        )
        expect(rows[0]).toMatchObject({
            status: 'ok',
            content: 'target.example.com',
        })
        expect(rows[1]).toMatchObject({
            status: 'invalid',
            reason: 'Write the CNAME target cdn.net with a trailing dot (cdn.net.) so it is not read as inside example.com',
        })
        expect(rows[2]).toMatchObject({ status: 'ok', content: 'cdn.net' })
    })

    it('takes the name of the line above for an indented line', () => {
        const { rows } = parseImport(
            'www IN A 203.0.113.10\n    IN A 203.0.113.11',
            ZONE
        )
        expect(rows[1]).toMatchObject({
            status: 'ok',
            name: 'www.example.com',
            content: '203.0.113.11',
        })
    })

    it('lists SOA and NS as managed elsewhere, brackets and comments included', () => {
        const { rows } = parseImport(
            [
                '@ IN SOA ns1.example.com. admin.example.com. (',
                '    2024010101 ; serial',
                '    3600 )',
                '@ IN NS ns1.example.com.',
            ].join('\n'),
            ZONE
        )
        expect(rows.map((row) => [row.status, row.line])).toEqual([
            ['managed', 1],
            ['managed', 4],
        ])
    })

    it('refuses a foreign origin, another class, and an unclosed quote', () => {
        expect(reasons('$ORIGIN other.org.')).toEqual([
            'The $ORIGIN is not example.com. Only this zone can be imported',
        ])
        expect(reasons('a CH TXT "x"')).toEqual([
            'Only the IN class is supported',
        ])
        expect(reasons('t IN TXT "abc')).toEqual([
            'A quoted string is never closed',
        ])
        expect(reasons('www IN A 1.2.3')).toEqual([
            'An A record takes an IPv4 address, such as 203.0.113.10',
        ])
    })
})

describe('what export writes, import reads back', () => {
    const records: ExportableRecord[] = [
        {
            type: 'A',
            name: 'example.com',
            content: '203.0.113.10',
            ttl: 300,
            proxied: false,
            editable: true,
        },
        {
            type: 'CNAME',
            name: 'www.example.com',
            content: 'example.com',
            ttl: 1,
            proxied: true,
            editable: true,
        },
        {
            type: 'TXT',
            name: 'example.com',
            content: 'v=spf1 -all',
            ttl: 3600,
            proxied: null,
            editable: true,
        },
        {
            type: 'MX',
            name: 'example.com',
            content: '10 mail.example.com',
            ttl: 1,
            proxied: null,
            editable: false,
        },
    ]
    const summary = (text: string) =>
        parseImport(text, ZONE).rows.map((row) =>
            row.status === 'ok'
                ? [row.type, row.name, row.content, row.ttl, row.proxied]
                : [row.status === 'managed' ? row.type : 'invalid']
        )
    const expected = [
        ['A', 'example.com', '203.0.113.10', 300, false],
        ['CNAME', 'www.example.com', 'example.com', 1, true],
        ['TXT', 'example.com', 'v=spf1 -all', 3600, null],
        ['MX'],
    ]

    it('through CSV', () => {
        expect(summary(toCsv(records))).toEqual(expected)
    })

    it('through a zone file', () => {
        expect(summary(toBind(ZONE, records))).toEqual(expected)
    })
})
