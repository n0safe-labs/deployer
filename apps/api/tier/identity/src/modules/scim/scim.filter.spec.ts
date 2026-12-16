import { describe, expect, it } from 'vitest'

import { ScimInvalid } from './scim.errors'
import {
    assertScimFilterForResource,
    compileScimFilter,
    evaluateScimFilter,
    parseScimFilterAst,
} from './scim.filter'

const parse = (filter: string) => {
    const ast = parseScimFilterAst(filter)
    if (ast === undefined) throw new Error('filter did not parse')
    return ast
}

const matches = (
    filter: string,
    attributes: Readonly<Record<string, unknown>>
): boolean => evaluateScimFilter(parse(filter), attributes)

const failureOf = (filter: string): ScimInvalid => {
    try {
        parseScimFilterAst(filter)
    } catch (error) {
        expect(error).toBeInstanceOf(ScimInvalid)
        expect((error as ScimInvalid).scimType).toBe('invalidFilter')
        return error as ScimInvalid
    }
    throw new Error(`expected filter to be rejected: ${filter}`)
}

describe('SCIM filter parser', () => {
    it('returns undefined for an empty filter', () => {
        expect(parseScimFilterAst(undefined)).toBeUndefined()
        expect(parseScimFilterAst('   ')).toBeUndefined()
    })

    it('parses every comparison operator with case-insensitive keywords', () => {
        for (const operator of ['eq', 'ne', 'co', 'sw', 'ew']) {
            const ast = parse(`USERNAME ${operator.toUpperCase()} "Jane"`)
            expect(ast).toMatchObject({
                type: 'compare',
                operator,
                path: { attribute: 'USERNAME' },
                value: 'Jane',
            })
        }
        const presence = parse('externalId PR')
        expect(presence).toMatchObject({
            type: 'compare',
            operator: 'pr',
            path: { attribute: 'externalId' },
        })
        expect('value' in presence).toBe(false)
    })

    it('parses boolean, number and null literals', () => {
        expect(parse('active eq true')).toMatchObject({
            operator: 'eq',
            value: true,
        })
        expect(parse('id eq 42')).toMatchObject({
            operator: 'eq',
            value: 42,
        })
        expect(parse('externalId eq null')).toMatchObject({
            operator: 'eq',
            value: null,
        })
    })

    it('unescapes quoted strings', () => {
        expect(parse('userName eq "a\\"b\\\\c"')).toMatchObject({
            value: 'a"b\\c',
        })
    })

    it('gives and tighter precedence than or and respects parentheses', () => {
        const ungrouped = parse(
            'userName eq "a" or userName eq "b" and active eq true'
        )
        expect(ungrouped.type).toBe('or')
        expect(
            matches('userName eq "a" or userName eq "b" and active eq true', {
                userName: 'b',
                active: false,
            })
        ).toBe(false)
        expect(
            matches('(userName eq "a" or userName eq "b") and active eq true', {
                userName: 'b',
                active: true,
            })
        ).toBe(true)
        expect(
            matches('(userName eq "a" or userName eq "b") and active eq true', {
                userName: 'b',
                active: false,
            })
        ).toBe(false)
    })

    it('supports value-path filters and trailing sub-attributes', () => {
        const ast = parse('emails[type eq "work"].value eq "x@example.com"')
        expect(ast).toMatchObject({
            type: 'compare',
            operator: 'eq',
            path: {
                attribute: 'emails',
                subAttribute: 'value',
                valueFilter: {
                    type: 'compare',
                    operator: 'eq',
                    value: 'work',
                },
            },
        })
    })

    it.each([
        ['unknown attribute', 'birthday eq "2000-01-01"'],
        ['unknown operator', 'userName xx "a"'],
        ['missing value', 'userName eq'],
        ['unquoted value', 'userName eq Jane'],
        ['unterminated string', 'userName eq "Jane'],
        ['bad escape', 'userName eq "a\\q"'],
        ['missing close paren', '(userName eq "a"'],
        ['trailing tokens', 'userName eq "a" garbage'],
        ['empty parens', '()'],
        ['malformed path', 'name..givenName eq "a"'],
        ['non-string co', 'active co true'],
    ])('rejects invalid filter: %s', (_label, filter) => {
        const error = failureOf(filter)
        expect(error.publicMessage()).toContain('SCIM filter')
    })

    it('rejects filters over the length, depth, token and node bounds', () => {
        failureOf(`userName eq "${'a'.repeat(1025)}"`)
        failureOf(`${'('.repeat(9)}active eq true${')'.repeat(9)}`)
        failureOf(
            Array.from({ length: 20 }, () => 'userName eq "x"').join(' and ')
        )
        failureOf(
            Array.from({ length: 40 }, () => 'active eq true').join(' and ')
        )
        expect(
            parse(`${'('.repeat(8)}active eq true${')'.repeat(8)}`).type
        ).toBe('compare')
    })
})

describe('SCIM filter evaluator', () => {
    const user = {
        id: 'mapping-1',
        userName: 'Jane@Example.com',
        externalId: 'okta-1',
        displayName: 'Jane Doe',
        active: true,
        name: {
            formatted: 'Jane Doe',
            givenName: 'Jane',
            familyName: 'Doe',
        },
        emails: [
            { value: 'jane@example.com', type: 'work', primary: true },
            { value: 'jane@personal.test', type: 'home', primary: false },
        ],
    }

    it('compares strings case-insensitively for eq and negates with ne', () => {
        expect(matches('userName eq "jane@example.com"', user)).toBe(true)
        expect(matches('userName ne "other@example.com"', user)).toBe(true)
        expect(matches('userName ne "JANE@EXAMPLE.COM"', user)).toBe(false)
    })

    it('evaluates co, sw, ew and pr against scalar and nested attributes', () => {
        expect(matches('userName co "example"', user)).toBe(true)
        expect(matches('userName sw "jane@"', user)).toBe(true)
        expect(matches('userName ew ".com"', user)).toBe(true)
        expect(matches('name.familyName eq "doe"', user)).toBe(true)
        expect(matches('name.givenName sw "ja"', user)).toBe(true)
        expect(matches('externalId pr', user)).toBe(true)
        expect(matches('externalId pr', { ...user, externalId: null })).toBe(
            false
        )
        expect(matches('name.formatted eq ""', user)).toBe(false)
    })

    it('handles boolean active and nested email value paths', () => {
        expect(matches('active eq true', user)).toBe(true)
        expect(matches('active eq false', user)).toBe(false)
        expect(matches('emails.value eq "jane@example.com"', user)).toBe(true)
        expect(
            matches('emails[type eq "work"].value eq "JANE@EXAMPLE.COM"', user)
        ).toBe(true)
        expect(
            matches('emails[type eq "home"].value eq "jane@example.com"', user)
        ).toBe(false)
        expect(matches('emails[type eq "home"].value sw "jane@"', user)).toBe(
            true
        )
    })

    it('compiles a filter into a reusable JS predicate', () => {
        const predicate = compileScimFilter(
            parse('active eq true and name.familyName co "do"')
        )
        expect(predicate(user)).toBe(true)
        expect(predicate({ ...user, active: false })).toBe(false)
    })

    it('validates resource-specific filterable attributes', () => {
        expect(() => {
            assertScimFilterForResource(
                parse('emails[type eq "work"].value eq "x@example.com"'),
                'User'
            )
        }).not.toThrow()
        expect(() => {
            assertScimFilterForResource(parse('role eq "operator"'), 'User')
        }).toThrow(ScimInvalid)
        expect(() => {
            assertScimFilterForResource(
                parse('displayName sw "Platform"'),
                'Group'
            )
        }).not.toThrow()
        expect(() => {
            assertScimFilterForResource(parse('userName eq "x"'), 'Group')
        }).toThrow(ScimInvalid)
    })
})
