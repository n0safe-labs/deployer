import { describe, expect, it } from 'vitest'

import { auditController } from '@deployer/nest-effect'

import { AcmeHttp01Controller } from './acme-http01.controller'

describe('BFF AcmeHttp01Controller access declarations', () => {
    it('declares exactly one delegated access middleware on every procedure', () => {
        const audit = auditController(new AcmeHttp01Controller(), 'acmeHttp01')
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
        expect(audit.publicSurface).toEqual([])
        expect(audit.declared).toEqual(
            expect.arrayContaining([
                'acmeHttp01.start',
                'acmeHttp01.resume',
                'acmeHttp01.status',
                'acmeHttp01.list',
                'acmeHttp01.cancel',
                'acmeHttp01.retry',
                'acmeHttp01.attempts',
            ])
        )
        expect(audit.delegated.map((entry) => entry.path)).toEqual(
            expect.arrayContaining([
                'acmeHttp01.start',
                'acmeHttp01.resume',
                'acmeHttp01.status',
                'acmeHttp01.list',
                'acmeHttp01.cancel',
                'acmeHttp01.retry',
                'acmeHttp01.attempts',
            ])
        )
    })
})
