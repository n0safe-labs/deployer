import { describe, expect, it } from 'vitest'

import type { RegistryTag } from '@deployer/bff-contracts'

import {
    filterRepositories,
    filterTags,
    imageForReference,
    imageForTag,
    isDigestReference,
    repositoryMatches,
    shortDigest,
    tagManifestNote,
} from './browse-model'

const tag = (overrides: Partial<RegistryTag> = {}): RegistryTag => ({
    name: 'v1',
    digest: `sha256:${'a'.repeat(64)}`,
    mediaType: 'application/vnd.oci.image.manifest.v1+json',
    sizeBytes: 1024,
    updatedAt: null,
    resolved: true,
    ...overrides,
})

describe('repository filter', () => {
    it('matches case-insensitively and treats an empty query as everything', () => {
        expect(repositoryMatches('acme/api', 'API')).toBe(true)
        expect(repositoryMatches('acme/api', 'db')).toBe(false)
        expect(repositoryMatches('acme/api', '  ')).toBe(true)
    })

    it('filters a page without changing the order the registry returned', () => {
        expect(
            filterRepositories(['acme/web', 'other/db', 'acme/api'], 'acme')
        ).toEqual(['acme/web', 'acme/api'])
    })
})

describe('tag filter', () => {
    it('filters by tag name and keeps every fact on the row', () => {
        const tags = [tag(), tag({ name: 'latest' }), tag({ name: 'v2' })]
        expect(filterTags(tags, 'v').map((entry) => entry.name)).toEqual([
            'v1',
            'v2',
        ])
        expect(filterTags(tags, '')[0]?.digest).toContain('sha256:')
    })
})

describe('image references', () => {
    it('leaves the Docker Hub host implicit and keeps every other host', () => {
        expect(imageForTag('docker.io', 'library/postgres', '16')).toBe(
            'library/postgres:16'
        )
        expect(imageForTag('ghcr.io', 'acme/api', 'v2')).toBe(
            'ghcr.io/acme/api:v2'
        )
    })

    it('uses @ for a digest reference', () => {
        const digest = `sha256:${'b'.repeat(64)}`
        expect(isDigestReference(digest)).toBe(true)
        expect(imageForReference('quay.io', 'acme/api', digest)).toBe(
            `quay.io/acme/api@${digest}`
        )
    })

    it('does not mistake a version tag for a digest', () => {
        expect(isDigestReference('v1.2.3')).toBe(false)
        expect(imageForTag('', 'acme/api', 'v1.2.3')).toBe('acme/api:v1.2.3')
    })
})

describe('honest tag facts', () => {
    it('shortens a digest without inventing one', () => {
        expect(shortDigest(null)).toBe('—')
        expect(shortDigest(`sha256:${'c'.repeat(64)}`)).toBe(
            `sha256:${'c'.repeat(12)}…`
        )
    })

    it('explains a tag whose manifest was not reported', () => {
        expect(tagManifestNote(tag())).toBeNull()
        expect(
            tagManifestNote(tag({ digest: null, resolved: false }))
        ).toContain('did not report')
    })
})
