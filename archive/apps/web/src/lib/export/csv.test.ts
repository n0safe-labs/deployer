import { describe, expect, it } from 'vitest'

import {
    exportFilename,
    exportFilterSlug,
    exportRows,
    filterLabel,
    withCsvHeader,
} from './csv'

const generated = new Date('2026-11-18T14:02:00.000Z')

/** Every line that is not a `#` header comment: the actual data. */
function dataLines(csv: string): string[] {
    return csv.split('\n').filter((line) => !line.startsWith('#'))
}

describe('exportHeader (through exportRows)', () => {
    it('names the active filters, the row count and the UTC instant', () => {
        const result = exportRows([{ id: 1, status: 'failed', env: 'prod' }], {
            route: 'docker/containers',
            filename: 'docker-containers',
            filters: { status: 'failed', env: 'prod' },
            generated,
        })
        expect(result.csv).toContain('# filters: status=failed env=prod')
        expect(result.csv).toContain('# route: docker/containers')
        expect(result.csv).toContain('# rows: 1')
        expect(result.csv).toContain('# generated: 2026-11-18T14:02:00.000Z')
    })

    it('says none when no filter is active', () => {
        const result = exportRows([{ id: 1 }], {
            route: 'audit',
            filename: 'audit',
            generated,
        })
        expect(result.csv).toContain('# filters: none')
        expect(result.filename).toBe('audit-2026-11-18.csv')
        expect(filterLabel()).toBe('none')
        expect(exportFilterSlug(undefined)).toBe('')
    })

    it('keeps a newline in a filter from forging a second header line', () => {
        const result = exportRows([], {
            route: 'audit',
            filename: 'audit',
            filters: { action: 'role\n# rows: 9999' },
            generated,
        })
        expect(
            result.csv.split('\n').filter((line) => line === '# rows: 9999')
        ).toEqual([])
        expect(
            result.csv.split('\n').filter((line) => line.startsWith('# rows:'))
        ).toHaveLength(1)
    })
})

describe('exportRows cap', () => {
    const rows = [{ id: 1 }, { id: 2 }, { id: 3 }]

    it('writes no more rows than the cap allows and discloses it', () => {
        const result = exportRows(rows, {
            route: 'audit',
            filename: 'audit',
            cap: 2,
            generated,
        })
        expect(result.rows).toBe(2)
        expect(result.truncated).toBe(true)
        expect(result.csv).toContain('# rows: 2')
        expect(result.csv).toContain('# cap: 2 (2 of 3 matching)')
        expect(dataLines(result.csv)).toEqual(['id', '1', '2'])
    })

    it('does not call an untouched cap a truncation', () => {
        const result = exportRows(rows, {
            route: 'audit',
            filename: 'audit',
            cap: 5000,
            generated,
        })
        expect(result.rows).toBe(3)
        expect(result.truncated).toBe(false)
        expect(result.csv).toContain('# cap: 5000 (not reached)')
    })
})

describe('exportRows formatting', () => {
    it('quotes separators and newlines and JSON-encodes objects', () => {
        const result = exportRows(
            [{ note: 'a,b', body: 'line\nbreak', detail: { a: 1 } }],
            { route: 'audit', filename: 'audit', generated }
        )
        expect(result.csv).toContain('note,body,detail')
        expect(result.csv).toContain('"a,b"')
        expect(result.csv).toContain('"line\nbreak"')
        expect(result.csv).toContain('"{""a"":1}"')
    })

    it('uses the caller column order when given', () => {
        const result = exportRows([{ b: 2, a: 1 }], {
            route: 'audit',
            filename: 'audit',
            columns: ['a', 'b'],
            generated,
        })
        expect(dataLines(result.csv)).toEqual(['a,b', '1,2'])
    })
})

describe('filename scope', () => {
    it('carries the filter slug and a safe extension', () => {
        expect(
            exportFilename('audit', {
                filters: { action: 'role-change' },
                generated,
            })
        ).toBe('audit-2026-11-18-action=role-change.csv')
        expect(
            exportFilename('service-env-abc-prod', {
                filters: { search: 'DB Host' },
                generated,
                extension: 'env',
            })
        ).toBe('service-env-abc-prod-2026-11-18-search=db-host.env')
    })
})

describe('withCsvHeader', () => {
    it('prepends the block without touching the server document', () => {
        const server = 'id,action\n1,role-change'
        const result = withCsvHeader(server, {
            route: 'operations/audit',
            filters: { action: 'role-change' },
            rows: 1,
            cap: 5000,
            capReached: false,
            generated,
        })
        expect(result.endsWith(server)).toBe(true)
        expect(result).toContain('# filters: action=role-change')
        expect(result).toContain('# cap: 5000 (not reached)')
    })
})
