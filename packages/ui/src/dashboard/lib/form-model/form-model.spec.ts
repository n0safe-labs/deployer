import { describe, expect, it } from 'vitest'

import { hasErrors, isDirty, rules, validateFields } from './form-model'

describe('rules', () => {
    it('required treats whitespace as empty', () => {
        const rule = rules.required('Enter a name')
        expect(rule('')).toBe('Enter a name')
        expect(rule('   ')).toBe('Enter a name')
        expect(rule('api')).toBeUndefined()
    })
    it('minLength and maxLength have sensible default messages', () => {
        expect(rules.minLength(3)('ab')).toBe('Use at least 3 characters')
        expect(rules.minLength(3)('abc')).toBeUndefined()
        expect(rules.maxLength(3)('abcd')).toBe('Use at most 3 characters')
        expect(rules.maxLength(3, 'Too long')('abcd')).toBe('Too long')
    })
    it('matches uses the pattern', () => {
        const rule = rules.matches(
            /^[a-z-]+$/,
            'Use lowercase letters and dashes'
        )
        expect(rule('api-gateway')).toBeUndefined()
        expect(rule('API')).toBe('Use lowercase letters and dashes')
    })
    it('email accepts plain addresses and rejects the rest', () => {
        const rule = rules.email()
        expect(rule('ada@example.com')).toBeUndefined()
        expect(rule(' ada@example.com ')).toBeUndefined()
        expect(rule('ada@example')).toBe('Enter a valid email address')
        expect(rule('ada')).toBe('Enter a valid email address')
    })
})

describe('validateFields', () => {
    const fieldRules = {
        name: [rules.required('Enter a name'), rules.minLength(3)],
        email: [rules.email()],
    }

    it('reports the first failing rule per field only', () => {
        expect(validateFields({ name: '', email: 'x' }, fieldRules)).toEqual({
            name: 'Enter a name',
            email: 'Enter a valid email address',
        })
        expect(
            validateFields({ name: 'ab', email: 'a@b.co' }, fieldRules)
        ).toEqual({
            name: 'Use at least 3 characters',
        })
    })
    it('returns no errors for valid input', () => {
        const errors = validateFields(
            { name: 'api', email: 'a@b.co' },
            fieldRules
        )
        expect(errors).toEqual({})
        expect(hasErrors(errors)).toBe(false)
    })
})

describe('hasErrors', () => {
    it('ignores undefined entries', () => {
        expect(hasErrors({ a: undefined })).toBe(false)
        expect(hasErrors({ a: 'bad' })).toBe(true)
    })
})

describe('isDirty', () => {
    it('compares shallowly', () => {
        expect(isDirty({ a: 'x', b: 1 }, { a: 'x', b: 1 })).toBe(false)
        expect(isDirty({ a: 'y', b: 1 }, { a: 'x', b: 1 })).toBe(true)
    })
    it('notices added and removed keys', () => {
        expect(isDirty({ a: 1 }, { a: 1, b: 2 })).toBe(true)
    })
})
