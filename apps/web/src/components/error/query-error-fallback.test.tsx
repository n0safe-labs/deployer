import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { renderPage } from '@/test-support'

import { QueryErrorFallback } from './QueryErrorFallback'

afterEach(cleanup)

describe('QueryErrorFallback', () => {
    it('announces the failure, shows the digest and offers diagnostics', () => {
        const error = Object.assign(new Error('boom'), { digest: 'abc123' })
        renderPage(<QueryErrorFallback error={error} onReset={() => {}} />)

        expect(screen.getByRole('alert')).toBeTruthy()
        expect(screen.getByText(/failed to load/i)).toBeTruthy()
        expect(screen.getByText(/abc123/)).toBeTruthy()
        expect(
            screen.getByRole('button', { name: /copy diagnostics/i })
        ).toBeTruthy()
    })
})
