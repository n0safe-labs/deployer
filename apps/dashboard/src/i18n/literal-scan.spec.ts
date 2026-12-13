import { describe, expect, it } from 'vitest'

import { findUsedMessageKeys, scanLiterals } from './literal-scan'

const scan = (content: string) =>
    scanLiterals([{ file: 'apps/dashboard/src/example.tsx', content }]).map(
        (finding) => finding.literal
    )

describe('scanLiterals', () => {
    it('finds JSX text', () => {
        expect(scan('export const X = () => <p>Ship it now</p>')).toEqual([
            'Ship it now',
        ])
    })

    it('finds user-visible attribute strings, direct and in branches', () => {
        expect(
            scan(
                `export const X = ({ shown }: { shown: boolean }) => (
                    <button aria-label={shown ? 'Hide password' : 'Show password'}><Icon aria-hidden /></button>
                )`
            )
        ).toEqual(['Hide password', 'Show password'])
        expect(
            scan(
                'export const X = () => <Field label="Email" hint="Work address" />'
            )
        ).toEqual(['Email', 'Work address'])
    })

    it('finds string literals in child-expression result position', () => {
        expect(
            scan(
                `export const X = ({ busy }: { busy: boolean }) => (
                    <span>{busy ? 'Signing in…' : 'Sign in'}</span>
                )`
            )
        ).toEqual(['Sign in', 'Signing in…'])
    })

    it('finds copy in elements nested inside child expressions', () => {
        expect(
            scan(
                `export const X = ({ ok }: { ok: boolean }) => (
                    <div>{ok && <p>All quiet</p>}</div>
                )`
            )
        ).toEqual(['All quiet'])
    })

    it('ignores comparisons, generics and separators', () => {
        expect(
            scan(
                `export const X = () => {
                    const flag = a < b
                    return <p>{'·'} {flag ? '<' : '>'}</p>
                }`
            )
        ).toEqual([])
        expect(
            scan(
                `export const X = () => {
                    const [value] = useState<string>('')
                    return <span>{value}</span>
                }`
            )
        ).toEqual([])
    })

    it('ignores comments and non-visible attributes', () => {
        expect(
            scan(
                `// <p>Not copy</p>
                 export const X = () => <p className="font-bold" id="title">Real text</p>`
            )
        ).toEqual(['Real text'])
    })

    it('keeps template substitutions verbatim in attribute results', () => {
        expect(
            scan(
                'export const X = ({ title }: { title: string }) => (\n' +
                    '    <p aria-label={`${title}: no data`} />\n' +
                    ')'
            )
        ).toEqual(['${title}: no data'])
    })
})

describe('findUsedMessageKeys', () => {
    it('counts quoted mentions and dynamic template prefixes', () => {
        const used = findUsedMessageKeys(
            [
                {
                    file: 'apps/dashboard/src/example.tsx',
                    content: `const a = t('nav.board')
                         const b = t(\`locale.\${option}\`)
                         // 'nav.groups' mentioned only in prose
                         const c = { labelKey: 'deep.people' }`,
                },
            ],
            ['nav.board', 'nav.groups', 'deep.people', 'locale.en', 'locale.de']
        )
        expect([...used].sort()).toEqual([
            'deep.people',
            'locale.de',
            'locale.en',
            'nav.board',
        ])
    })
})
