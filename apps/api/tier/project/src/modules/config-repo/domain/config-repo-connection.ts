import type { ConfigRepoConnectionProvider } from '@deployer/schema/global/project/config-repo-connection'

/** Human provider name used in typed refusal reasons. */
export function configRepoProviderLabel(
    provider: ConfigRepoConnectionProvider | 'unknown'
): string {
    switch (provider) {
        case 'github':
            return 'GitHub'
        case 'gitlab':
            return 'GitLab'
        case 'bitbucket':
            return 'Bitbucket'
        case 'gitea':
            return 'Gitea'
        case 'generic':
            return 'Git'
        default:
            return 'Git provider'
    }
}

/**
 * Remove credentials from a remote URL for display / logs.
 *
 * `https://user:token@host/org/repo.git` becomes `https://host/org/repo.git`.
 * SCP-style `git@host:org/repo.git` carries an SSH username, not a password, and
 * is kept as written. A string that cannot be parsed still has an embedded
 * `scheme://userinfo@` segment stripped so a token cannot survive a fallback.
 */
export function redactConfigRepoRemoteUrl(url: string | null): string | null {
    if (url === null) return null
    const trimmed = url.trim()
    if (trimmed === '') return trimmed
    if (/^[^/@\s]+@[^:/\s]+:.+/.test(trimmed) && !trimmed.includes('://')) {
        return trimmed
    }
    try {
        const parsed = new URL(trimmed)
        if (
            parsed.protocol === 'http:' ||
            parsed.protocol === 'https:' ||
            parsed.protocol === 'ssh:' ||
            parsed.protocol === 'git:'
        ) {
            if (parsed.username !== '' || parsed.password !== '') {
                parsed.username = ''
                parsed.password = ''
            }
        }
        return parsed.toString()
    } catch {
        return trimmed.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1')
    }
}

/** True when an HTTP(S) remote embeds credentials (rejected in favour of write-only accessToken). */
export function remoteUrlHasEmbeddedCredentials(url: string): boolean {
    try {
        const parsed = new URL(url.trim())
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return false
        }
        return parsed.username !== '' || parsed.password !== ''
    } catch {
        return false
    }
}

/** Replace a known secret literal in a diagnostic string; defence in depth for provider errors. */
export function redactSecretText(text: string, secret: string | null): string {
    if (secret === null || secret === '') return text
    return text.split(secret).join('[redacted]')
}
