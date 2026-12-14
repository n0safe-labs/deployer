import {
    RESERVED_HOST_LABELS,
    normalizeHost,
} from '@deployer/shared/core/modules/platform-ingress/services/reserved-hosts/reserved-hosts'

/**
 * The record types a service may provision through the platform's DNS provider.
 *
 * The contract narrows the body, but the server cannot trust that: the same
 * procedure is reachable over the OpenAPI surface, and the contract is a
 * description of what a caller *should* send, not a barrier. Keep this list next
 * to the check, not derived from a request.
 */
export const PROVISIONABLE_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT'] as const

export type ProvisionableRecordType =
    (typeof PROVISIONABLE_RECORD_TYPES)[number]

export type ProvisionedRecordCheck =
    | { readonly ok: true; readonly name: string }
    | { readonly ok: false; readonly reason: string }

export function isProvisionableRecordType(
    type: string
): type is ProvisionableRecordType {
    return (PROVISIONABLE_RECORD_TYPES as readonly string[]).includes(type)
}

/**
 * Validate a record a service asks the provider to create (SEC-008 / NET-005).
 *
 * The platform's DNS provider account is shared, so an unchecked name is a
 * cross-project write primitive: any service could point its own zone at
 * another project's zone and create records there. Three rules close that:
 *
 * 1. the type is one of the provisionable four;
 * 2. the name resolves INSIDE the project's zone (a bare label is taken as
 *    `<label>.<zone>`, a fully-qualified name must already end in `.zone`);
 * 3. the zone apex and its platform labels (`api.`, `web.`, `setup.`,
 *    `console.`) are refused — they belong to the platform, not a service
 *    (NET-006).
 *
 * Pure, because the two network services must apply EXACTLY the same rule and a
 * second copy is how they drift.
 */
export function checkProvisionedRecord(input: {
    readonly type: string
    readonly name: string
    readonly zoneName: string | null
}): ProvisionedRecordCheck {
    if (!isProvisionableRecordType(input.type)) {
        return {
            ok: false,
            reason: `Record type ${input.type} is not allowed; use ${PROVISIONABLE_RECORD_TYPES.join(', ')}`,
        }
    }

    const zone = normalizeHost(input.zoneName ?? '')
    if (zone === '') {
        return {
            ok: false,
            reason: 'No DNS zone is configured for this project; set the network zone first',
        }
    }

    const requested = input.name.trim().toLowerCase().replace(/\.$/, '')
    if (requested === '') {
        return { ok: false, reason: 'A record name is required' }
    }
    if (requested.includes('*')) {
        return {
            ok: false,
            reason: 'Wildcard records are not provisioned through a service',
        }
    }

    // A bare label is relative to the zone; a fully-qualified name must already be
    // inside it. `x.example.com` with zone `example.com` stays as given, while
    // `x.other.com` becomes `x.other.com.example.com`, which is still inside the
    // zone (and therefore harmless), never a write outside it.
    const fqdn =
        requested === '@'
            ? zone
            : requested === zone || requested.endsWith(`.${zone}`)
              ? requested
              : `${requested}.${zone}`

    if (fqdn !== zone && !fqdn.endsWith(`.${zone}`)) {
        return {
            ok: false,
            reason: `Record name must be inside the project's zone ${zone}`,
        }
    }
    if (fqdn === zone) {
        return {
            ok: false,
            reason: `The zone apex ${zone} belongs to the platform; provision a subdomain instead`,
        }
    }

    const relative = fqdn.slice(0, -(zone.length + 1))
    const firstLabel = relative.split('.')[0] ?? ''
    if ((RESERVED_HOST_LABELS as readonly string[]).includes(firstLabel)) {
        return {
            ok: false,
            reason: `${fqdn} is a reserved platform host`,
        }
    }

    // Send the provider an explicit fully-qualified name inside the zone. A bare
    // label is relative, but a fully-qualified string is unambiguous: the provider
    // can never read `evil.com` as a write outside `example.com`.
    return { ok: true, name: fqdn }
}
