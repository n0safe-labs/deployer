import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { AcmeHttp01Controller } from './acme-http01.controller'

describe('AcmeHttp01Controller access declarations', () => {
    it('declares exactly one access middleware on every procedure', () => {
        const audit = auditController(new AcmeHttp01Controller(), 'acmeHttp01')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.declared).toEqual(
            expect.arrayContaining([
                'acmeHttp01.start',
                'acmeHttp01.resume',
                'acmeHttp01.get',
                'acmeHttp01.list',
                'acmeHttp01.cancel',
                'acmeHttp01.retry',
                'acmeHttp01.attempts',
            ])
        )
    })

    it('has no public oRPC procedures (the challenge route is a plain Nest controller outside the ledger)', () => {
        const audit = auditController(new AcmeHttp01Controller(), 'acmeHttp01')
        expect(audit.publicSurface).toEqual([])
        expect(audit.deferred).toEqual([])
    })
})
