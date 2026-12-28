/**
 * Map project's serviceDomainUrls peer rows to the runtime URL shape.
 *
 * Kept byte-identical to the retired domain-routing mapper: a `/` base
 * path normalizes to the empty string (not null), and host is
 * `<subdomain>.<domain>` or the bare domain.
 */
export type ResolvedServiceUrl = {
    mappingId: string
    host: string
    domain: string
    subdomain: string | null
    basePath: string | null
    fullUrl: string
    isPrimary: boolean
    sslEnabled: boolean
    sslProvider: 'letsencrypt' | 'custom' | 'none'
}

export type RouteSyncResult = {
    success: boolean
    reason?: string
    urls: ResolvedServiceUrl[]
    primaryUrl: string | null
    configId?: string
}

export type ServiceDomainUrlRow = {
    readonly id: string
    readonly subdomain: string | null
    readonly basePath: string | null
    readonly isPrimary: boolean
    readonly sslEnabled: boolean
    readonly sslProvider: 'letsencrypt' | 'custom' | 'none'
    readonly domain: string
}

const normalizeBasePath = (basePath: string): string => {
    const trimmed = basePath.trim()
    if (!trimmed || trimmed === '/') return ''
    return `/${trimmed.replace(/^\/+/, '').replace(/\/+$/, '')}`
}

export function mapServiceDomainUrls(
    rows: readonly ServiceDomainUrlRow[]
): ResolvedServiceUrl[] {
    return rows.map((row): ResolvedServiceUrl => {
        const subdomain = row.subdomain?.trim() ? row.subdomain.trim() : null
        const basePath = row.basePath?.trim()
            ? normalizeBasePath(row.basePath)
            : null
        const host = subdomain ? `${subdomain}.${row.domain}` : row.domain
        return {
            mappingId: row.id,
            host,
            domain: row.domain,
            subdomain,
            basePath,
            fullUrl: `https://${host}${basePath ?? ''}`,
            isPrimary: row.isPrimary,
            sslEnabled: row.sslEnabled,
            sslProvider:
                row.sslProvider === 'custom' || row.sslProvider === 'none'
                    ? row.sslProvider
                    : 'letsencrypt',
        }
    })
}

export function pickPrimaryServiceUrl(
    urls: readonly ResolvedServiceUrl[]
): ResolvedServiceUrl | undefined {
    return urls.find((url) => url.isPrimary) ?? urls[0]
}
