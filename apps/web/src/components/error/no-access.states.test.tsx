import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage } from '@/test-support'

import { NoAccess } from './NoAccess'
import { isNoAccessCode } from './no-access-state'

afterEach(cleanup)

describe('isNoAccessCode', () => {
    it('maps FORBIDDEN and NOT_FOUND to the same no-access state', () => {
        expect(isNoAccessCode('FORBIDDEN')).toBe(true)
        expect(isNoAccessCode('NOT_FOUND')).toBe(true)
    })

    it('leaves other and missing codes to the normal error handling', () => {
        expect(isNoAccessCode('CONFLICT')).toBe(false)
        expect(isNoAccessCode('INTERNAL_SERVER_ERROR')).toBe(false)
        expect(isNoAccessCode(null)).toBe(false)
        expect(isNoAccessCode(undefined)).toBe(false)
    })
})

describe('NoAccess', () => {
    it('says "ask an owner" without naming the resource or its existence', () => {
        renderPage(<NoAccess />)
        expect(screen.getByText(/don.t have access/i)).toBeTruthy()
        expect(screen.getByText(/ask an owner/i)).toBeTruthy()
        expect(screen.queryByText(/not found/i)).toBeNull()
    })
})
