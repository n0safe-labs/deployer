import '@orpc/effect/extensions/effect'

import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { CertificateIssuanceController } from './certificate-issuance.controller'

const source = readFileSync(
    new URL('./certificate-issuance.controller.ts', import.meta.url),
    'utf8'
)

describe('CertificateIssuanceController access declarations', () => {
    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(
            new CertificateIssuanceController(),
            'reachability'
        )
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect([...audit.declared].sort()).toEqual([
            'reachability.checkCertificateReachability',
            'reachability.issueCertificate',
            'reachability.listCertificateRenewalAttempts',
            'reachability.provisionCertificate',
        ])
    })

    it('uses requireSystemActor(fleet) + accessDelegated for provisionCertificate', () => {
        expect(source.match(/@Implement\(/g)).toHaveLength(4)
        expect(
            source.match(/\.use\(requireSystemActor\('fleet'\)\)/g)
        ).toHaveLength(1)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(1)
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(3)
        expect(source.match(/\.use\(accessRequired\(/g)).toHaveLength(3)
    })

    it('refuses provisionCertificate when no system-actor claim is presented', async () => {
        await expect(
            callProcedure(
                new CertificateIssuanceController().provisionCertificate(),
                { domain: 'example.com', wildcard: true, dnsProviderId: null },
                { request: new Request('http://fleet.test/rpc') }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    })
})
