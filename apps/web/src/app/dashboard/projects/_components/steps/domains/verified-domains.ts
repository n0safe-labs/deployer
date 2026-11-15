/** Minimal shape of a project domain as returned by the domains contract. */
export interface ProjectDomainLike {
    id: string
    domain: string
    verificationStatus: string
}

/** Only a verified domain may be published as a service's public host. */
export function isVerifiedDomain(domain: ProjectDomainLike): boolean {
    return domain.verificationStatus === 'verified'
}

/** Drop selections that are not backed by a verified project domain. */
export function pruneUnverifiedDomains(
    selected: readonly string[],
    domains: readonly ProjectDomainLike[]
): string[] {
    const verified = new Set(
        domains.filter(isVerifiedDomain).map((domain) => domain.domain)
    )
    return selected.filter((name) => verified.has(name))
}
