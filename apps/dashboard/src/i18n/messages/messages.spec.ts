import { describe, expect, it } from 'vitest'

import { de } from './messages/de'
import { en } from './messages/en'

const englishKeys = Object.keys(en).sort()

describe('message catalogs', () => {
    it('defines the same keys in German and English', () => {
        expect(Object.keys(de).sort()).toEqual(englishKeys)
    })

    it('has no empty English value', () => {
        for (const key of englishKeys) {
            expect(en[key as keyof typeof en].trim(), key).not.toBe('')
        }
    })

    it('has no empty German value', () => {
        for (const key of englishKeys) {
            expect(de[key as keyof typeof de].trim(), key).not.toBe('')
        }
    })

    it('keeps placeholders identical across locales', () => {
        const placeholders = (value: string) =>
            [...value.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort()

        for (const key of englishKeys) {
            const typed = key as keyof typeof en
            expect(placeholders(de[typed]), key).toEqual(
                placeholders(en[typed])
            )
        }
    })
})
