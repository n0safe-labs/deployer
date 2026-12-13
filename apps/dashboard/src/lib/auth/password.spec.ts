import { describe, expect, it } from 'vitest'

import { generatePassword, passwordStrength } from './password'

describe('passwordStrength', () => {
    it('calls anything under 8 characters too short', () => {
        expect(passwordStrength('abc').level).toBe(0)
        expect(passwordStrength('1234567').word).toBe('Too short')
    })

    it('calls a common or repeated password weak', () => {
        expect(passwordStrength('password').level).toBe(1)
        expect(passwordStrength('aaaaaaaaaa').level).toBe(1)
    })

    it('calls a short single-class password weak', () => {
        expect(passwordStrength('abcdefgh').level).toBe(1)
    })

    it('rewards length and mixed characters', () => {
        expect(passwordStrength('abcdefghijkl').level).toBe(2)
        expect(passwordStrength('Abcdefg1').level).toBe(2)
        expect(passwordStrength('Abcdefghijk1').level).toBe(3)
        expect(passwordStrength('correct horse battery').level).toBe(3)
    })
})

describe('generatePassword', () => {
    it('makes a password of the asked length from readable characters', () => {
        const value = generatePassword()
        expect(value).toHaveLength(16)
        expect(value).toMatch(/^[A-HJKMNP-Za-hjkmnp-z2-9]+$/)
        expect(generatePassword(24)).toHaveLength(24)
    })

    it('does not repeat itself', () => {
        expect(generatePassword()).not.toBe(generatePassword())
    })

    it('is rated strong', () => {
        expect(passwordStrength(generatePassword()).level).toBe(3)
    })
})
