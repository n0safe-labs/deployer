import { describe, expect, it } from 'vitest'

import { auditModules } from '@deployer/shared/server'

import { StatusDomainsRoutingController } from './status-domains-routing.controller'
import { StatusDomainsController } from './status-domains.controller'

/**
 * Every status-domain procedure carries exactly one access declaration
 * (`accessDelegated`) after `requireAuth`, and no procedure is unauditable.
 */
const mounted = {
    controllers: {
        values: () => [
            {
                instance: new StatusDomainsController(),
                metatype: StatusDomainsController,
            },
            {
                instance: new StatusDomainsRoutingController(),
                metatype: StatusDomainsRoutingController,
            },
        ],
    },
}

const { audit, unauditable } = auditModules([mounted])

describe('StatusDomainsController access declarations', () => {
    it('audits every implemented procedure without ambiguity', () => {
        expect(unauditable).toEqual([])
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('covers every status-domain procedure', () => {
        for (const method of [
            'list',
            'get',
            'status',
            'add',
            'remove',
            'verify',
            'requestCertificate',
            'installCertificate',
            'history',
            'routeBinding',
            'publishRoute',
            'renewCertificate',
            'rollbackCertificate',
        ]) {
            expect(
                audit.declared.some((path) => path.includes(method)),
                `missing declared access for ${method}`
            ).toBe(true)
        }
        expect(audit.declared.length).toBeGreaterThanOrEqual(13)
    })
})
