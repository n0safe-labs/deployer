/**
 * Dialog copy for the project domain list, kept pure so the "what happens next"
 * sentences can be tested without rendering the dialogs.
 *
 * Two rules shape the copy:
 *  - state only what the API actually does (the primary flag moves; removal deletes
 *    the row and keeps no history), and
 *  - name the fields the API does not return (redirect rules, exact DNS record
 *    values) instead of inventing them.
 */
export interface DomainFacts {
    domain: string
    isPrimary: boolean
    verificationMethod?: string | undefined
    verificationStatus?: string | undefined
}

export interface DomainDialogCopy {
    title: string
    effects: string[]
    unknown: string[]
    confirmLabel: string
}

function ownershipRecord(method: string | undefined): string {
    if (method === 'txt_record') return 'TXT ownership record'
    if (method === 'cname_record') return 'CNAME ownership record'
    return 'ownership record (TXT or CNAME)'
}

export function changePrimaryCopy({
    target,
    currentPrimary,
}: {
    target: DomainFacts
    currentPrimary: DomainFacts | null | undefined
}): DomainDialogCopy {
    const previous =
        currentPrimary && currentPrimary.domain !== target.domain
            ? currentPrimary.domain
            : null
    const effects = [
        previous === null
            ? `No other domain is labelled primary right now; the label moves to ${target.domain}.`
            : `${previous} is the primary domain now; the primary label moves to ${target.domain}.`,
        `${target.domain} becomes the project's primary (canonical) domain. Services keep their own domain mappings, so their URLs come from the service mapping, not from this flag.`,
        previous === null
            ? 'No redirect is created.'
            : `Requests to ${previous} keep answering as before; no redirect from ${previous} to ${target.domain} is created.`,
    ]
    const unknown = [
        'The API stores the primary flag only and returns no redirect rules, so it cannot show which hosts redirect where.',
    ]
    if (
        target.verificationStatus !== undefined &&
        target.verificationStatus !== 'verified'
    ) {
        unknown.push(
            `${target.domain} is not verified yet: the label changes, but services cannot bind to it until verification passes.`
        )
    }
    return {
        title: `Make ${target.domain} the primary domain?`,
        effects,
        unknown,
        confirmLabel: 'Make primary',
    }
}

export function removeDomainCopy({
    target,
    currentPrimary,
    otherDomains,
}: {
    target: DomainFacts
    currentPrimary: DomainFacts | null | undefined
    otherDomains: DomainFacts[]
}): DomainDialogCopy {
    const effects = [
        `${target.domain} is unlinked from this project, and every service bound to it stops answering on it.`,
    ]
    if (target.isPrimary) {
        effects.push(
            "This is the project's primary domain. The API keeps no previous-primary history and deletes the row as-is, so no primary is restored automatically: the project has no primary until you choose one."
        )
        const candidates = otherDomains
            .filter((domain) => domain.domain !== target.domain)
            .map((domain) => domain.domain)
        effects.push(
            candidates.length === 0
                ? 'This is the only domain in the project; add another to have a primary afterwards.'
                : `Pick the next primary from: ${candidates.join(', ')}.`
        )
    } else {
        effects.push(
            currentPrimary
                ? `${currentPrimary.domain} stays the project's primary domain.`
                : 'No domain is primary, so removing this one changes nothing about the primary flag.'
        )
    }
    effects.push(
        `The ${ownershipRecord(target.verificationMethod)} created for ${target.domain} stays at your DNS provider: this action never deletes provider records.`,
        `The DNS record(s) that point ${target.domain} at this stack also stay at the provider, so the name may keep resolving to this stack until you delete them.`
    )
    return {
        title: `Remove ${target.domain}?`,
        effects,
        unknown: [
            'The number of affected service bindings is returned only after removal; the domain list does not include it.',
            'Exact DNS record names and values are not returned by the domain list, so they cannot be listed here.',
        ],
        confirmLabel: 'Remove domain',
    }
}
