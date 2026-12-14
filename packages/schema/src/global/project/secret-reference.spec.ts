import { describe, expect, it } from 'vitest'

import {
    parseSecretReferenceValue,
    SECRET_REFERENCE_NAME_PATTERN,
    SECRET_REFERENCE_VALUE_PATTERN,
    secretReferenceText,
} from './secret-reference'

describe('secret reference name pattern', () => {
    it('is the declarative registry pattern, verbatim', () => {
        // packages/contracts/project/modules/declarative/schemas.ts line 25:
        // `export const declarativeSecretNamePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/`
        // The schema package cannot import the contracts package (cycle), so
        // this pins the copy to that exact source text.
        expect(SECRET_REFERENCE_NAME_PATTERN.source).toBe(
            '^[a-z0-9][a-z0-9._-]{0,63}$'
        )
        expect(SECRET_REFERENCE_VALUE_PATTERN.source).toBe(
            '^\\$\\{\\{\\s*secrets\\.([a-z0-9][a-z0-9._-]{0,63})\\s*\\}\\}$'
        )
    })

    it('accepts registry names and refuses everything else', () => {
        for (const name of [
            'a',
            'db-pass',
            'db.password',
            'db_pass',
            'a'.padEnd(64, 'x'),
        ]) {
            expect(SECRET_REFERENCE_NAME_PATTERN.test(name)).toBe(true)
        }
        for (const name of [
            '',
            'DB_PASS',
            '_db',
            '-db',
            '.db',
            'db pass',
            'db/pass',
            'a'.padEnd(65, 'x'),
        ]) {
            expect(SECRET_REFERENCE_NAME_PATTERN.test(name)).toBe(false)
        }
    })
})

describe('parseSecretReferenceValue', () => {
    it('reads a whole-value reference, ignoring padding inside the braces', () => {
        expect(parseSecretReferenceValue('${{secrets.db-pass}}')).toBe(
            'db-pass'
        )
        expect(parseSecretReferenceValue('${{ secrets.db-pass }}')).toBe(
            'db-pass'
        )
        expect(
            parseSecretReferenceValue('${{\tsecrets.db.password_1\n}}')
        ).toBe('db.password_1')
    })

    it('refuses anything that is not exactly one whole-value reference', () => {
        for (const value of [
            '',
            'plain-literal',
            'prefix-${{secrets.db-pass}}',
            '${{secrets.db-pass}}-suffix',
            '${{secrets.db-pass}}${{secrets.other}}',
            '${secrets.db-pass}',
            '${{secrets.DB_PASS}}',
            '${{secrets.}}',
            '${{secrets.-bad}}',
            '${{secret.db-pass}}',
            ' ${{secrets.db-pass}}',
            '${{secrets.db-pass}} ',
            '${{ secrets.db pass }}',
            'secret://db-pass',
        ]) {
            expect(parseSecretReferenceValue(value)).toBeNull()
        }
        expect(parseSecretReferenceValue(null)).toBeNull()
        expect(parseSecretReferenceValue(undefined)).toBeNull()
        expect(parseSecretReferenceValue(42)).toBeNull()
    })

    it('round-trips the canonical text', () => {
        expect(secretReferenceText('db-pass')).toBe('${{secrets.db-pass}}')
        expect(parseSecretReferenceValue(secretReferenceText('db-pass'))).toBe(
            'db-pass'
        )
    })
})
