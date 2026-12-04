import type { RegistryTag } from '@deployer/bff-contracts'

/**
 * FEAT-042 — the registry browser's pure vocabulary.
 *
 * The API already filters the catalog it scanned locally; these helpers only make the screen's
 * matching rules explicit and testable (case-insensitive substring, tag search, image spelling).
 * They never invent a digest, a tag age, or a repository the API did not return.
 */

/** The registry facts the browser needs: fleet's host and the screen's own name. */
export interface RegistryBrowserTarget {
    id: string
    name: string
    host: string
}

/** A repository name matches when the query is a case-insensitive substring of it. */
export function repositoryMatches(repository: string, query: string): boolean {
    const needle = query.trim().toLowerCase()
    return needle === '' || repository.toLowerCase().includes(needle)
}

/** The same rule the fleet client applies, kept here for filtering pages already on screen. */
export function filterRepositories(
    repositories: readonly string[],
    query: string
): string[] {
    return repositories.filter((repository) =>
        repositoryMatches(repository, query)
    )
}

/** A tag matches the local tag filter the same way. */
export function filterTags(
    tags: readonly RegistryTag[],
    query: string
): RegistryTag[] {
    const needle = query.trim().toLowerCase()
    return needle === ''
        ? [...tags]
        : tags.filter((tag) => tag.name.toLowerCase().includes(needle))
}

/** True when a reference is a manifest digest rather than a tag. */
export function isDigestReference(reference: string): boolean {
    return /^[a-z0-9]+:[0-9a-f]{32,}$/i.test(reference.trim())
}

/**
 * A pullable image reference. Docker Hub's host is left implicit because that is how image
 * names are written (`library/postgres:16`); every other registry keeps its host.
 */
export function imageForReference(
    host: string,
    repository: string,
    reference: string
): string {
    const normalizedHost = host.trim().toLowerCase()
    const prefix =
        normalizedHost === '' ||
        normalizedHost === 'docker.io' ||
        normalizedHost === 'registry-1.docker.io'
            ? ''
            : `${normalizedHost}/`
    return isDigestReference(reference)
        ? `${prefix}${repository}@${reference.trim()}`
        : `${prefix}${repository}:${reference.trim()}`
}

/** The image a tag row would prefill. */
export function imageForTag(
    host: string,
    repository: string,
    tag: string
): string {
    return imageForReference(host, repository, tag)
}

/** A digest short enough for a table cell; the full value stays in the title/aria text. */
export function shortDigest(digest: string | null): string {
    if (digest === null) return '—'
    return digest.length <= 19 ? digest : `${digest.slice(0, 19)}…`
}

/** What a tag row can honestly say about its manifest. */
export function tagManifestNote(tag: RegistryTag): string | null {
    if (tag.resolved) return null
    return 'The registry did not report this tag’s manifest.'
}
