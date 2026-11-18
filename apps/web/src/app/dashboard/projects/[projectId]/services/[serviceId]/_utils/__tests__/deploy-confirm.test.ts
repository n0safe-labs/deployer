import { describe, expect, it } from 'vitest'

import { describeDeploySource, unsavedConfigWarning } from '../deploy-confirm'

/** The deploy confirm names the source it will build, never "latest". */
describe('describeDeploySource', () => {
    it('names a commit and its repository', () => {
        expect(
            describeDeploySource({
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/api.git',
                commitSha: 'abcdef1234567890',
            })
        ).toEqual({ kind: 'commit', label: 'abcdef1 from acme/api' })
    })

    it('falls back to the branch when no commit is pinned', () => {
        expect(
            describeDeploySource({
                sourceType: 'gitlab',
                repositoryUrl: 'https://gitlab.com/acme/api',
                branch: 'release',
            })
        ).toEqual({ kind: 'commit', label: 'release from acme/api' })
    })

    it('names the image of a custom source', () => {
        expect(
            describeDeploySource({
                sourceType: 'custom',
                customData: { image: 'ghcr.io/acme/api:1.4.0' },
            })
        ).toEqual({ kind: 'image', label: 'ghcr.io/acme/api:1.4.0' })
    })

    it('names an uploaded bundle', () => {
        expect(
            describeDeploySource({
                sourceType: 'upload',
                uploadId: 'upload-1',
                fileName: 'bundle.tar.gz',
            })
        ).toEqual({ kind: 'upload', label: 'bundle.tar.gz' })
    })

    it('admits when only the provider config is known', () => {
        expect(
            describeDeploySource({ sourceType: 'custom', customData: {} })
        ).toEqual({ kind: 'custom', label: 'the saved provider configuration' })
    })
})

describe('unsavedConfigWarning', () => {
    it('says nothing when the buffer is clean', () => {
        expect(unsavedConfigWarning(0)).toBeNull()
    })

    it('names the count and the fact that the saved config ships', () => {
        expect(unsavedConfigWarning(1)).toContain('1 unsaved configuration')
        expect(unsavedConfigWarning(1)).toContain('saved configuration')
        expect(unsavedConfigWarning(3)).toContain('3 unsaved configuration')
    })
})
