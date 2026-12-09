import { describe, expect, it } from 'vitest'

import {
    ACTIVE_ORGANIZATION_COOKIE,
    ACTIVE_ORGANIZATION_HEADER,
    DEFAULT_ORGANIZATION_ID,
    currentOrganizationId,
    organizationIdOf,
    runWithTenant,
    tenantEdge,
} from './tenant-context'

import type { INestApplication } from '@nestjs/common'
import type { RequestHandler } from 'express'

function headersOf(entries: Record<string, string>): Headers {
    return new Headers(entries)
}

describe('organizationIdOf', () => {
    it('prefers the internal header over the cookie', () => {
        expect(
            organizationIdOf(
                headersOf({
                    [ACTIVE_ORGANIZATION_HEADER]: 'org-from-header',
                    cookie: `${ACTIVE_ORGANIZATION_COOKIE}=org-from-cookie`,
                })
            )
        ).toBe('org-from-header')
    })

    it('falls back to the cookie when the header is absent', () => {
        expect(
            organizationIdOf(
                headersOf({
                    cookie: `theme=dark; ${ACTIVE_ORGANIZATION_COOKIE}=org-from-cookie`,
                })
            )
        ).toBe('org-from-cookie')
    })

    it('falls back to the cookie when the header is junk', () => {
        expect(
            organizationIdOf(
                headersOf({
                    [ACTIVE_ORGANIZATION_HEADER]: '../../etc/passwd',
                    cookie: `${ACTIVE_ORGANIZATION_COOKIE}=org-from-cookie`,
                })
            )
        ).toBe('org-from-cookie')
    })

    it('returns the default organization when neither is present', () => {
        expect(organizationIdOf(headersOf({ cookie: 'theme=dark' }))).toBe(
            DEFAULT_ORGANIZATION_ID
        )
        expect(organizationIdOf(headersOf({}))).toBe(DEFAULT_ORGANIZATION_ID)
    })

    it('rejects junk in both sources', () => {
        expect(
            organizationIdOf(
                headersOf({
                    [ACTIVE_ORGANIZATION_HEADER]: '   ',
                    cookie: `${ACTIVE_ORGANIZATION_COOKIE}=org with spaces`,
                })
            )
        ).toBe(DEFAULT_ORGANIZATION_ID)
        expect(
            organizationIdOf(
                headersOf({
                    [ACTIVE_ORGANIZATION_HEADER]: 'org/other',
                })
            )
        ).toBe(DEFAULT_ORGANIZATION_ID)
    })

    it('rejects an id longer than 64 characters', () => {
        const tooLong = 'a'.repeat(65)
        expect(
            organizationIdOf(
                headersOf({ [ACTIVE_ORGANIZATION_HEADER]: tooLong })
            )
        ).toBe(DEFAULT_ORGANIZATION_ID)
    })

    it('accepts a quoted, percent-encoded cookie value', () => {
        expect(
            organizationIdOf(
                headersOf({
                    cookie: `${ACTIVE_ORGANIZATION_COOKIE}="org%2Dcookie"`,
                })
            )
        ).toBe('org-cookie')
    })
})

describe('runWithTenant', () => {
    it('isolates nested runs and restores the outer tenant', () => {
        expect(currentOrganizationId()).toBe(DEFAULT_ORGANIZATION_ID)

        runWithTenant('org-outer', () => {
            expect(currentOrganizationId()).toBe('org-outer')

            runWithTenant('org-inner', () => {
                expect(currentOrganizationId()).toBe('org-inner')
            })

            expect(currentOrganizationId()).toBe('org-outer')
        })

        expect(currentOrganizationId()).toBe(DEFAULT_ORGANIZATION_ID)
    })

    it('falls back to the default organization for a junk id', () => {
        runWithTenant('not a valid id', () => {
            expect(currentOrganizationId()).toBe(DEFAULT_ORGANIZATION_ID)
        })
    })
})

describe('tenantEdge', () => {
    it('seeds the tenant context from the request headers', () => {
        let mounted: RequestHandler | undefined
        const app = {
            use: (handler: RequestHandler) => {
                mounted = handler
            },
        } as unknown as INestApplication

        tenantEdge().mount(app)
        expect(mounted).toBeDefined()

        let observed: string | undefined
        mounted?.(
            {
                headers: {
                    cookie: `${ACTIVE_ORGANIZATION_COOKIE}=org-edge`,
                },
            } as never,
            {} as never,
            () => {
                observed = currentOrganizationId()
            }
        )
        expect(observed).toBe('org-edge')
        expect(currentOrganizationId()).toBe(DEFAULT_ORGANIZATION_ID)
    })
})
