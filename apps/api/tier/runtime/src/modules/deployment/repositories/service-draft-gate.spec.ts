import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { assertServiceDeployable } from './service-draft-gate'

describe('assertServiceDeployable', () => {
    it('allows active and absent states', () => {
        expect(() => assertServiceDeployable('active')).not.toThrow()
        expect(() => assertServiceDeployable(null)).not.toThrow()
        expect(() => assertServiceDeployable(undefined)).not.toThrow()
    })

    it('refuses draft with typed RuntimeInvalid naming publish', () => {
        expect(() => assertServiceDeployable('draft')).toThrow(RuntimeInvalid)
        expect(() => assertServiceDeployable('draft')).toThrow(
            /draft.*publish/i
        )
    })
})
