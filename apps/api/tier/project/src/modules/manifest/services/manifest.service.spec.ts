import { describe, expect, it } from 'vitest'

import {
    deployerManifestSchema,
    manifestApplyInputSchema,
    manifestPlanInputSchema,
} from '@deployer/project-contracts'

const manifest = deployerManifestSchema.parse({
    apiVersion: 'deployer/v1',
    project: { name: 'shop' },
})

describe('ManifestService environment requirement', () => {
    it('parses an omitted environment as undefined, never production', () => {
        expect(
            manifestPlanInputSchema.parse({ manifest }).environment
        ).toBeUndefined()
        expect(
            manifestApplyInputSchema.parse({ manifest }).environment
        ).toBeUndefined()
    })

    // An omitted environment is NOT a refusal and NOT production. The YAML
    // screen applies a file without naming an environment, so plan/apply carry
    // `null` and resolve only the unscoped defaults; a scoped overlay is added
    // only when the caller names an environment. Deployments are the place
    // that requires a concrete environment, and they say so there.
})
