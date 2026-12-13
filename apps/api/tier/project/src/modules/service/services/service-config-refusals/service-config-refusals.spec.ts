import { describe, expect, it } from 'vitest'

import { refusedServiceConfigFields } from './service-config-refusals'

describe('refusedServiceConfigFields (PROJ-040)', () => {
    it('refuses a storage quota on create', () => {
        expect(
            refusedServiceConfigFields({ resourceLimits: { storage: '5g' } })
        ).toEqual([expect.stringContaining('resourceLimits.storage')])
    })

    it('tolerates the stored value echoed back on update', () => {
        expect(
            refusedServiceConfigFields(
                { resourceLimits: { storage: '5g' } },
                { resourceLimits: { storage: '5g' } }
            )
        ).toEqual([])
    })

    it('refuses a changed storage quota on update', () => {
        expect(
            refusedServiceConfigFields(
                { resourceLimits: { storage: '10g' } },
                { resourceLimits: { storage: '5g' } }
            )
        ).toEqual([expect.stringContaining('resourceLimits.storage')])
    })

    it('refuses a non-null traefikConfig', () => {
        expect(
            refusedServiceConfigFields({ traefikConfig: { http: {} } })
        ).toEqual([expect.stringContaining('traefikConfig')])
    })

    it('accepts null/absent values (nothing to refuse)', () => {
        expect(
            refusedServiceConfigFields({
                resourceLimits: null,
                traefikConfig: null,
            })
        ).toEqual([])
        expect(refusedServiceConfigFields({})).toEqual([])
    })
})
