import { describe, expect, it } from 'vitest'

import { parseDeclarativeYaml } from './yaml'

describe('parseDeclarativeYaml', () => {
    it('returns a parsed document with no diagnostics', () => {
        const result = parseDeclarativeYaml(
            'apiVersion: deployer/v1\nkind: Project\nproject:\n  name: shop\n'
        )
        expect(result.diagnostics).toEqual([])
        expect(result.value).toMatchObject({
            apiVersion: 'deployer/v1',
            project: { name: 'shop' },
        })
    })

    it('turns a syntax error into yaml_syntax without throwing', () => {
        const result = parseDeclarativeYaml('apiVersion: [\n')
        expect(result.value).toBeNull()
        expect(result.diagnostics).toHaveLength(1)
        expect(result.diagnostics[0]).toMatchObject({
            path: '$',
            code: 'yaml_syntax',
            severity: 'error',
        })
    })

    it('reports an empty file and a comments-only file', () => {
        for (const source of ['', '   \n\t', '# only a comment\n']) {
            const result = parseDeclarativeYaml(source)
            expect(result.value).toBeNull()
            expect(result.diagnostics[0]?.code).toBe('empty_document')
        }
    })

    it('does not treat a present null document as data', () => {
        expect(parseDeclarativeYaml('null\n').diagnostics[0]?.code).toBe(
            'empty_document'
        )
    })
})
