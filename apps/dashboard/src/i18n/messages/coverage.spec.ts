import { describe, expect, it } from 'vitest'

import { ADMIN, DEEP_LINKS, INBOX, WORK } from '@/lib/nav'

import { de } from './messages/de'
import { en } from './messages/en'

const NAV_ITEMS = [...WORK, ...ADMIN, INBOX]

describe('catalog coverage', () => {
    it('covers every nav label and description in both catalogs', () => {
        for (const item of NAV_ITEMS) {
            expect(en[item.labelKey], `${item.href} label (en)`).toBeTruthy()
            expect(de[item.labelKey], `${item.href} label (de)`).toBeTruthy()
            if (item.descriptionKey !== undefined) {
                expect(
                    en[item.descriptionKey],
                    `${item.href} description (en)`
                ).toBeTruthy()
                expect(
                    de[item.descriptionKey],
                    `${item.href} description (de)`
                ).toBeTruthy()
            }
        }
    })

    it('covers every deep-link label, description and group', () => {
        for (const link of DEEP_LINKS) {
            expect(en[link.labelKey], `${link.href} label (en)`).toBeTruthy()
            expect(de[link.labelKey], `${link.href} label (de)`).toBeTruthy()
            expect(en[link.groupKey], `${link.href} group (en)`).toBeTruthy()
            expect(de[link.groupKey], `${link.href} group (de)`).toBeTruthy()
            if (link.descriptionKey !== undefined) {
                expect(
                    en[link.descriptionKey],
                    `${link.href} description (en)`
                ).toBeTruthy()
                expect(
                    de[link.descriptionKey],
                    `${link.href} description (de)`
                ).toBeTruthy()
            }
        }
    })
})
