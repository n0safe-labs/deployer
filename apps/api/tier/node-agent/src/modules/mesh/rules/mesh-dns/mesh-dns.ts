import z from 'zod/v4'

/**
 * Mesh DNS — the names a member resolves over the overlay, and the rules that make every agent answer the same.
 *
 * Three sources, one plan:
 *
 *   members   `<name>.mesh` -> the member's overlay address, from the roster (`AgentInfo.overlay`), no new state;
 *             the node id is an alias, and two members that derive the same name are disambiguated by a suffix of
 *             their node id — the same member loses on every agent, because the roster is the same on every agent.
 *   hosts     the replicated `dns.records` setting, written by the API from the lanes and the routes: the private door
 *             of the nodes that run Traefik, and one record per service. The agent never derives these, so a partition
 *             still answers from the last value it holds.
 *   wildcard  `*.<domain>` -> the door addresses, so a lane name resolves without a record per service.
 *
 * Split horizon is a lookup rule, not two record sets. The domains named in the setting are the names the platform
 * serves; a member asking for one gets the mesh answer from this plan. A name outside every domain is REFUSED, never
 * forwarded: the agent holds no public record and does not consult public DNS, so a public answer cannot leak through
 * a member's resolver.
 */

/** Roster setting key holding the mesh DNS plan the API writes. */
export const MESH_DNS_SETTING_KEY = 'dns.records'

/** The zone members live under unless the setting renames it. */
export const DEFAULT_MEMBER_DOMAIN = 'mesh'

const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/

const dnsName = z
    .string()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, 'must be a DNS name')

const ipv4 = z.string().regex(IPV4, 'must be an IPv4 address')

const addresses = z.array(ipv4).min(1).max(64)

/**
 * The `dns.records` roster setting.
 *
 * `domains` are the names the platform serves over the mesh, including the private lane domain and any public lane
 * domain whose members should get the private answer (split horizon). `hosts` are exact names, `wildcard` is what
 * every `*.<domain>` reaches. A malformed setting changes nothing: the agent keeps the plan it has.
 */
export const meshDnsSettingSchema = z.object({
    memberDomain: dnsName.default(DEFAULT_MEMBER_DOMAIN),
    domains: z.array(dnsName).min(1).max(16),
    wildcard: z.array(ipv4).max(64).default([]),
    hosts: z
        .array(z.object({ name: dnsName, addresses }))
        .max(512)
        .default([]),
})

export type MeshDnsSetting = z.infer<typeof meshDnsSettingSchema>

/** A member as DNS sees it: its id, the name it publishes, and the overlay address it answers on. */
export type MeshDnsMember = {
    readonly nodeId: string
    readonly labels?: Readonly<Record<string, string>>
    readonly overlay?: { readonly meshAddress: string } | null
}

export type MeshDnsRecord = {
    readonly name: string
    readonly kind: 'member' | 'host' | 'wildcard'
    readonly addresses: readonly string[]
    /** The member a record names; null for a setting-written record. */
    readonly nodeId: string | null
}

export type MeshDnsPlan = {
    readonly memberDomain: string
    readonly domains: readonly string[]
    readonly records: readonly MeshDnsRecord[]
}

export type MeshDnsLookup =
    | {
          readonly status: 'answer'
          readonly name: string
          readonly kind: MeshDnsRecord['kind']
          readonly addresses: readonly string[]
          readonly nodeId: string | null
      }
    | { readonly status: 'nxdomain'; readonly name: string }
    /** Outside every domain this resolver serves: not ours to answer, and never forwarded. */
    | { readonly status: 'refused'; readonly name: string }

/** Lower case, no trailing dot: the form every comparison uses. */
export function normalizeDnsName(name: string): string {
    return name.trim().toLowerCase().replace(/\.+$/, '')
}

/** A DNS label that is valid and stable for any node id or label, including one that is not DNS at all. */
export function dnsLabel(value: string): string {
    const normalized = normalizeDnsName(value)
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 63)
    return normalized === '' ? 'node' : normalized
}

/** FNV-1a, the same hash the overlay and the replica pick use: stable across processes. */
function hash(text: string): string {
    let value = 0x811c9dc5
    for (let index = 0; index < text.length; index += 1) {
        value ^= text.charCodeAt(index)
        value = Math.imul(value, 0x01000193) >>> 0
    }
    return value.toString(16).padStart(8, '0').slice(0, 6)
}

/** The name a member asks to be known by: the platform id when it published one, else its agent id. */
export function memberLabel(member: MeshDnsMember): string {
    return dnsLabel(member.labels?.['deployer.node-id'] ?? member.nodeId)
}

/** Sorted and deduplicated: two agents with the same records answer in the same order. */
function normalizeAddresses(values: readonly string[]): readonly string[] {
    return [...new Set(values)].sort()
}

type NamedMember = {
    readonly nodeId: string
    readonly label: string
    readonly address: string
}

/**
 * Allocates one name per member, deterministically.
 *
 * A collision is settled by node id: the lowest id keeps the bare label, every other claimant gets
 * `<label>-<hash(nodeId)>`. Every agent sorts the same roster the same way, so the same member loses everywhere;
 * no clock, no admission order, no coordinator.
 */
function allocateMemberNames(
    members: readonly NamedMember[]
): ReadonlyMap<string, string> {
    const used = new Set<string>()
    const names = new Map<string, string>()
    for (const member of [...members].sort(
        (left, right) =>
            left.label.localeCompare(right.label) ||
            left.nodeId.localeCompare(right.nodeId)
    )) {
        let candidate = member.label
        if (used.has(candidate)) {
            candidate = `${member.label}-${hash(member.nodeId)}`
        }
        let attempt = 2
        while (used.has(candidate)) {
            candidate = `${member.label}-${hash(member.nodeId)}-${String(attempt)}`
            attempt += 1
        }
        used.add(candidate)
        names.set(member.nodeId, candidate)
    }
    return names
}

/**
 * Every name this agent answers, from the roster and the replicated setting.
 *
 * Members without an overlay are left out: a name that resolves to nothing is worse than a name that does not exist,
 * because a client would try the address and time out instead of failing fast.
 */
export function planMeshDns(
    members: readonly MeshDnsMember[],
    setting: MeshDnsSetting
): MeshDnsPlan {
    const memberDomain = normalizeDnsName(setting.memberDomain)
    const named = members.flatMap((member): NamedMember[] =>
        member.overlay === null || member.overlay === undefined
            ? []
            : [
                  {
                      nodeId: member.nodeId,
                      label: memberLabel(member),
                      address: member.overlay.meshAddress,
                  },
              ]
    )
    const primary = allocateMemberNames(named)

    const records: MeshDnsRecord[] = []
    const claimed = new Set<string>()
    const add = (record: MeshDnsRecord) => {
        if (claimed.has(record.name)) return
        claimed.add(record.name)
        records.push(record)
    }

    const sortedMembers = [...named].sort((left, right) =>
        left.nodeId.localeCompare(right.nodeId)
    )
    for (const member of sortedMembers) {
        add({
            kind: 'member',
            name: `${primary.get(member.nodeId) ?? member.label}.${memberDomain}`,
            addresses: [member.address],
            nodeId: member.nodeId,
        })
    }
    // Aliases come after every primary, so a node whose id happens to equal another member's label cannot take that
    // member's name: the primary allocation wins the namespace.
    for (const member of sortedMembers) {
        const alias = `${dnsLabel(member.nodeId)}.${memberDomain}`
        add({
            kind: 'member',
            name: alias,
            addresses: [member.address],
            nodeId: member.nodeId,
        })
    }

    const wildcard = normalizeAddresses(setting.wildcard)
    if (wildcard.length > 0) {
        for (const domain of [...setting.domains].sort()) {
            add({
                kind: 'wildcard',
                name: `*.${normalizeDnsName(domain)}`,
                addresses: wildcard,
                nodeId: null,
            })
        }
    }

    for (const host of setting.hosts) {
        add({
            kind: 'host',
            name: normalizeDnsName(host.name),
            addresses: normalizeAddresses(host.addresses),
            nodeId: null,
        })
    }

    return {
        memberDomain,
        domains: [...new Set(setting.domains.map(normalizeDnsName))].sort(),
        records: records.sort((left, right) =>
            left.name.localeCompare(right.name)
        ),
    }
}

const isInDomain = (name: string, domain: string): boolean =>
    name.endsWith(`.${domain}`)

/**
 * Answers one name from the plan.
 *
 * Exact record first, then the most specific wildcard. A name inside a served domain with no record is NXDOMAIN — the
 * public answer is never a fallback, which is what makes split horizon true rather than a preference. A name outside
 * every domain is REFUSED: this resolver is not authoritative for it and must not forward it anywhere.
 */
export function lookupMeshDns(plan: MeshDnsPlan, query: string): MeshDnsLookup {
    const name = normalizeDnsName(query)
    const zones = [...plan.domains, plan.memberDomain]
    if (!zones.some((zone) => isInDomain(name, zone))) {
        return { status: 'refused', name }
    }

    const exact = plan.records.find((record) => record.name === name)
    if (exact !== undefined) {
        return {
            status: 'answer',
            name,
            kind: exact.kind,
            addresses: exact.addresses,
            nodeId: exact.nodeId,
        }
    }

    const wildcard = plan.records
        .filter(
            (record) =>
                record.kind === 'wildcard' &&
                isInDomain(name, record.name.slice(2))
        )
        .sort((left, right) => right.name.length - left.name.length)[0]
    if (wildcard !== undefined) {
        return {
            status: 'answer',
            name,
            kind: wildcard.kind,
            addresses: wildcard.addresses,
            nodeId: wildcard.nodeId,
        }
    }

    return { status: 'nxdomain', name }
}

/** Why a present setting was rejected; null when there was none or it was valid. */
export type MeshDnsSettingParse = {
    readonly setting: MeshDnsSetting | null
    readonly error: string | null
}

export function parseMeshDnsSetting(
    raw: string | undefined
): MeshDnsSettingParse {
    if (raw === undefined) return { setting: null, error: null }
    let value: unknown
    try {
        value = JSON.parse(raw)
    } catch (error: unknown) {
        return {
            setting: null,
            error: error instanceof Error ? error.message : String(error),
        }
    }
    const parsed = meshDnsSettingSchema.safeParse(value)
    return parsed.success
        ? { setting: parsed.data, error: null }
        : { setting: null, error: parsed.error.message }
}
