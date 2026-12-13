import { describe, expect, it } from 'vitest'

import { isForbiddenError, isNotFound, isUnauthorized } from './http-errors'

describe('isUnauthorized', () => {
    it('accepts the UNAUTHORIZED code', () => {
        expect(isUnauthorized({ code: 'UNAUTHORIZED' })).toBe(true)
    })

    it('accepts a numeric or string status', () => {
        expect(isUnauthorized({ status: 401 })).toBe(true)
        expect(isUnauthorized({ status: '401' })).toBe(true)
    })

    it('accepts a nested data.status, numeric or string', () => {
        expect(isUnauthorized({ data: { status: 401 } })).toBe(true)
        expect(isUnauthorized({ data: { status: '401' } })).toBe(true)
    })

    it('rejects everything else', () => {
        expect(isUnauthorized({ status: 403 })).toBe(false)
        expect(isUnauthorized({ status: '500' })).toBe(false)
        expect(isUnauthorized({ code: 'FORBIDDEN' })).toBe(false)
        expect(isUnauthorized({ data: { status: 200 } })).toBe(false)
        expect(isUnauthorized({ data: null })).toBe(false)
        expect(isUnauthorized(new Error('401'))).toBe(false)
        expect(isUnauthorized('401')).toBe(false)
        expect(isUnauthorized(null)).toBe(false)
        expect(isUnauthorized(undefined)).toBe(false)
    })
})

describe('isNotFound', () => {
    it('accepts the NOT_FOUND code and the numeric 404 status', () => {
        expect(isNotFound({ code: 'NOT_FOUND' })).toBe(true)
        expect(isNotFound({ status: 404 })).toBe(true)
        expect(isNotFound({ data: { status: 404 } })).toBe(true)
        expect(isNotFound({ data: { code: 'NOT_FOUND' } })).toBe(true)
    })

    it('recognizes a missing incident (formerly isMissingError)', () => {
        expect(isNotFound({ code: 'NOT_FOUND' })).toBe(true)
        expect(isNotFound({ data: { status: 404 } })).toBe(true)
        expect(isNotFound({ status: 403 })).toBe(false)
    })

    it('rejects string statuses and everything else', () => {
        expect(isNotFound({ status: '404' })).toBe(false)
        expect(isNotFound({ data: { status: '404' } })).toBe(false)
        expect(isNotFound({ status: 500 })).toBe(false)
        expect(isNotFound({ code: 'INTERNAL_SERVER_ERROR' })).toBe(false)
        expect(isNotFound({ data: { code: 'FORBIDDEN' } })).toBe(false)
        expect(isNotFound({ data: null })).toBe(false)
        expect(isNotFound(new Error('404'))).toBe(false)
        expect(isNotFound('404')).toBe(false)
        expect(isNotFound(404)).toBe(false)
        expect(isNotFound(null)).toBe(false)
        expect(isNotFound(undefined)).toBe(false)
    })
})

describe('isForbiddenError', () => {
    it('accepts the FORBIDDEN code and the numeric 403 status', () => {
        expect(isForbiddenError({ code: 'FORBIDDEN' })).toBe(true)
        expect(isForbiddenError({ status: 403 })).toBe(true)
        expect(isForbiddenError({ data: { status: 403 } })).toBe(true)
        expect(isForbiddenError({ data: { code: 'FORBIDDEN' } })).toBe(true)
    })

    it('rejects string statuses and everything else', () => {
        expect(isForbiddenError({ status: '403' })).toBe(false)
        expect(isForbiddenError({ data: { status: '403' } })).toBe(false)
        expect(isForbiddenError({ code: 'INTERNAL_SERVER_ERROR' })).toBe(false)
        expect(isForbiddenError({ data: { code: 'NOT_FOUND' } })).toBe(false)
        expect(isForbiddenError({ data: null })).toBe(false)
        expect(isForbiddenError(new Error('fetch failed'))).toBe(false)
        expect(isForbiddenError({ status: 500 })).toBe(false)
        expect(isForbiddenError('FORBIDDEN')).toBe(false)
        expect(isForbiddenError(403)).toBe(false)
        expect(isForbiddenError(null)).toBe(false)
        expect(isForbiddenError(undefined)).toBe(false)
    })
})
