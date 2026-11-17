import { describe, expect, it } from 'vitest'

import { galleryEnabled } from './gallery-enabled'

describe('galleryEnabled', () => {
    it('is on outside production', () => {
        expect(galleryEnabled({ NODE_ENV: 'development' })).toBe(true)
        expect(galleryEnabled({ NODE_ENV: 'test' })).toBe(true)
    })

    it('is off in production unless the operator opts in', () => {
        expect(galleryEnabled({ NODE_ENV: 'production' })).toBe(false)
        expect(
            galleryEnabled({
                NODE_ENV: 'production',
                NEXT_PUBLIC_DEV_GALLERY: 'false',
            })
        ).toBe(false)
    })

    it('honours the explicit opt-in', () => {
        expect(
            galleryEnabled({
                NODE_ENV: 'production',
                NEXT_PUBLIC_DEV_GALLERY: 'true',
            })
        ).toBe(true)
        expect(
            galleryEnabled({
                NODE_ENV: 'production',
                NEXT_PUBLIC_DEV_GALLERY: '1',
            })
        ).toBe(true)
    })
})
