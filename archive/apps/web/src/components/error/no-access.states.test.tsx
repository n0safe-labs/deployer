import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage } from '@/test-support'

import { isNoAccessCode } from './no-access-state'
import { NoAccess } from './NoAccess'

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

    it('does not nest a second main landmark or a duplicate h1', () => {
        const { container } = renderPage(<NoAccess />)
        expect(container.querySelectorAll('main')).toHaveLength(0)
        expect(container.querySelectorAll('h1')).toHaveLength(1)
    })
})
