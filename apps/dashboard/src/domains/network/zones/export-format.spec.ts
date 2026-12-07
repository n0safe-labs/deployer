import { describe, expect, it } from 'vitest'

import {
    CSV_HEADER,
    absoluteName,
    bindLine,
    bindTxt,
    buildExport,
    csvField,
    exportFileName,
    toBind,
    toCsv,
    toJson,
    ttlWord,
    type ExportableRecord,
} from './export-format'

const apex: ExportableRecord = {
    type: 'A',
    name: 'example.com',
    content: '203.0.113.10',
    ttl: 300,
    proxied: false,
    editable: true,
}
const www: ExportableRecord = {
    type: 'CNAME',
    name: 'www.example.com',
    content: 'example.com',
    ttl: 1,
    proxied: true,
    editable: true,
}
const spf: ExportableRecord = {
    type: 'TXT',
    name: 'example.com',
    content: 'v=spf1 include:_spf.google.com ~all',
    ttl: 3600,
    proxied: null,
    editable: true,
}
const mx: ExportableRecord = {
    type: 'MX',
    name: 'example.com',
    content: '10 mail.example.com',
    ttl: 1,
    proxied: null,
    editable: false,
}
const all = [apex, www, spf, mx]

describe('csvField', () => {
    it('leaves a plain value alone', () => {
        expect(csvField('203.0.113.10')).toBe('203.0.113.10')
        expect(csvField('v=spf1 ~all')).toBe('v=spf1 ~all')
    })

    it('quotes a value with a comma', () => {
        expect(csvField('a,b')).toBe('"a,b"')
    })

    it('doubles the quotes inside a quoted value', () => {
        expect(csvField('say "hi"')).toBe('"say ""hi"""')
    })

    it('quotes a value with a line break or a space at an end', () => {
        expect(csvField('one\ntwo')).toBe('"one\ntwo"')
        expect(csvField(' pad')).toBe('" pad"')
        expect(csvField('pad ')).toBe('"pad "')
    })
})

describe('toCsv', () => {
    it('writes the header and one line per record, with auto for a TTL of 1', () => {
        expect(toCsv(all)).toBe(
            [
                CSV_HEADER,
                'A,example.com,203.0.113.10,300,false,true',
                'CNAME,www.example.com,example.com,auto,true,true',
                'TXT,example.com,v=spf1 include:_spf.google.com ~all,3600,,true',
                'MX,example.com,10 mail.example.com,auto,,false',
                '',
            ].join('\n')
        )
    })

    it('writes only the header for no records', () => {
        expect(toCsv([])).toBe(`${CSV_HEADER}\n`)
    })

    it('quotes a TXT value that holds a comma and a quote', () => {
        const text: ExportableRecord = { ...spf, content: 'k=1, "x"' }
        expect(toCsv([text]).split('\n')[1]).toBe(
            'TXT,example.com,"k=1, ""x""",3600,,true'
        )
    })
})

describe('toJson', () => {
    it('keeps every field, the TTL as a number, and null for no proxy', () => {
        expect(JSON.parse(toJson([spf, mx]))).toEqual([
            {
                type: 'TXT',
                name: 'example.com',
                content: 'v=spf1 include:_spf.google.com ~all',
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
        ])
    })

    it('ends with a line feed', () => {
        expect(toJson([]).endsWith('\n')).toBe(true)
        expect(toJson([])).toBe('[]\n')
    })
})

describe('bind', () => {
    it('writes a TTL only when it is not automatic, and always the IN class', () => {
        expect(bindLine(apex)).toBe('example.com. 300 IN A 203.0.113.10')
        expect(bindLine({ ...apex, ttl: 1 })).toBe(
            'example.com. IN A 203.0.113.10'
        )
    })

    it('writes a CNAME target as an absolute name and marks a proxied record', () => {
        expect(bindLine(www)).toBe(
            'www.example.com. IN CNAME example.com. ; proxied'
        )
    })

    it('quotes TXT text', () => {
        expect(bindLine(spf)).toBe(
            'example.com. 3600 IN TXT "v=spf1 include:_spf.google.com ~all"'
        )
    })

    it('includes a read-only type and marks it', () => {
        expect(bindLine(mx)).toBe(
            'example.com. IN MX 10 mail.example.com ; read-only here'
        )
    })

    it('escapes backslashes and quotes in TXT text', () => {
        expect(bindTxt('say "hi" \\ ok')).toBe('"say \\"hi\\" \\\\ ok"')
    })

    it('writes empty TXT text as an empty string', () => {
        expect(bindTxt('')).toBe('""')
    })

    it('cuts TXT text longer than 255 characters into pieces', () => {
        const pieces = bindTxt('a'.repeat(300)).split(' ')
        expect(pieces).toHaveLength(2)
        expect(pieces[0]).toBe(`"${'a'.repeat(255)}"`)
        expect(pieces[1]).toBe(`"${'a'.repeat(45)}"`)
    })

    it('writes a header with the count and the origin, then the lines', () => {
        const lines = toBind('example.com', all).split('\n')
        expect(lines[0]).toBe('; example.com: 4 records')
        expect(lines[3]).toBe('$ORIGIN example.com.')
        expect(lines.slice(4)).toEqual([
            'example.com. 300 IN A 203.0.113.10',
            'www.example.com. IN CNAME example.com. ; proxied',
            'example.com. 3600 IN TXT "v=spf1 include:_spf.google.com ~all"',
            'example.com. IN MX 10 mail.example.com ; read-only here',
            '',
        ])
    })

    it('says one record in the singular', () => {
        expect(toBind('example.com.', [apex]).split('\n')[0]).toBe(
            '; example.com: 1 record'
        )
    })
})

describe('names and files', () => {
    it('adds one trailing dot', () => {
        expect(absoluteName('a.example.com')).toBe('a.example.com.')
        expect(absoluteName('a.example.com.')).toBe('a.example.com.')
    })

    it('words a TTL', () => {
        expect(ttlWord(1)).toBe('auto')
        expect(ttlWord(600)).toBe('600')
    })

    it('names the file after the zone and the format', () => {
        expect(exportFileName('Example.com', 'csv')).toBe(
            'example.com-records.csv'
        )
        expect(exportFileName('example.com', 'json')).toBe(
            'example.com-records.json'
        )
        expect(exportFileName('example.com', 'bind')).toBe(
            'example.com-records.zone'
        )
        expect(exportFileName('weird/name', 'csv')).toBe(
            'weird_name-records.csv'
        )
    })

    it('builds a file with its name, type and text', () => {
        const file = buildExport('csv', 'example.com', [apex])
        expect(file.fileName).toBe('example.com-records.csv')
        expect(file.mime).toContain('text/csv')
        expect(file.text.startsWith(CSV_HEADER)).toBe(true)
    })
})
