import type {
    EnvironmentDiff,
    EnvironmentDiffGroup,
    EnvironmentDiffItem,
    EnvironmentDiffUnavailable,
} from '@deployer/bff-contracts/modules/environments-diff'

/**
 * The pure divergence diff (E03-B).
 *
 * Inputs are what the project service's reads already proved: both
 * environment summaries and their full config records (`rules`, `trigger`,
 * `domainConfig`, `deploymentConfig`, `requireApproval` — runtime
 * `metadata` is excluded), both variable lists, and the project's service
 * links. A null list means that read FAILED — the matching groups are
 * omitted entirely and the caller lists the section in `unavailable`, so
 * the output never claims equality it did not read. A config field absent
 * (`undefined`) on either side is simply not compared: no item is emitted
 * for a field that was not read on both sides.
 *
 * Secrets compare by presence, and by named reference when a `ref` names a
 * source other than `env:<variableId>`. The variable list carries no hash
 * (and `masked` is a constant mask), and a secret value is never read here
 * (the list carries `value: null` for secrets). A secret present on both
 * sides WITHOUT a comparable named ref is reported as not compared —
 * never as equal.
 */

export type DiffEnvironmentSummary = {
    id: string
    name: string
    kind: 'stable' | 'preview' | 'ephemeral'
    status: string
    paused: boolean
    description?: string | null
}

/**
 * The full environment config record, as read by `getEnvironment`.
 *
 * Every field is optional because `undefined` means "not read on this
 * side" — the pure diff emits no item for a field absent on either side.
 * A `null` field (e.g. no trigger) IS a read value and compares normally.
 * Runtime `metadata` is deliberately not part of this record.
 */
export type DiffEnvironmentConfig = {
    rules?: unknown
    trigger?: unknown
    domainConfig?: unknown
    deploymentConfig?: unknown
    requireApproval?: boolean
}

export type DiffVariableEntry = {
    key: string
    serviceId?: string | null
    isSecret: boolean
    value: string | null
    ref?: string | null
    masked?: string | null
    hasValue?: boolean
    isDynamic?: boolean
    template?: string | null
}

export type DiffServiceLink = {
    serviceId: string
    environmentId: string
    serviceName: string
    isEnabled: boolean
    overrides: Record<string, unknown> | null
}

export type DiffInputs = {
    left: DiffEnvironmentSummary
    right: DiffEnvironmentSummary
    leftConfig?: DiffEnvironmentConfig | null
    rightConfig?: DiffEnvironmentConfig | null
    leftVariables: readonly DiffVariableEntry[] | null
    rightVariables: readonly DiffVariableEntry[] | null
    links: readonly DiffServiceLink[] | null
    unavailable: readonly EnvironmentDiffUnavailable[]
    generatedAt: string
}

const GROUP_ORDER = [
    'config',
    'variables',
    'secrets',
    'services',
    'links',
] as const

function item(
    name: string,
    left: string | null,
    right: string | null,
    note: string | null
): EnvironmentDiffItem {
    return { name, left, right, note }
}

function byName(a: EnvironmentDiffItem, b: EnvironmentDiffItem): number {
    const name = a.name.localeCompare(b.name)
    if (name !== 0) return name
    return (a.note ?? '').localeCompare(b.note ?? '')
}

function group(
    kind: EnvironmentDiffGroup['kind'],
    items: EnvironmentDiffItem[]
): EnvironmentDiffGroup {
    const sorted = [...items].sort(byName)
    return { kind, count: sorted.length, items: sorted }
}

/**
 * The comparable named reference of a secret entry, or null when it has
 * none. The variable list exposes no hash, so presence — plus this ref,
 * when it names a source — is all a secret comparison can honestly use.
 */
function secretNamedRef(entry: DiffVariableEntry): string | null {
    // `env:<variableId>` refs are per-row ids: two environments never share
    // one, so they prove nothing about the material. Any other ref (a
    // named source) is comparable.
    if (entry.ref && !entry.ref.startsWith('env:')) return entry.ref
    return null
}

function secretDisplay(entry: DiffVariableEntry): string {
    const namedRef = secretNamedRef(entry)
    if (namedRef !== null) return `secret (${namedRef})`
    return entry.hasValue === false ? 'secret (no value)' : 'secret present'
}

function plainDisplay(entry: DiffVariableEntry): string | null {
    if (entry.isDynamic && entry.template != null) return entry.template
    if (entry.value != null) return entry.value
    return entry.masked ?? null
}

function stableStringify(value: unknown): string {
    if (
        value === undefined ||
        typeof value === 'function' ||
        typeof value === 'symbol'
    ) {
        return 'null'
    }
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value)
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableStringify).join(',')}]`
    }
    const entries = Object.entries(value as Record<string, unknown>).sort(
        ([a], [b]) => a.localeCompare(b)
    )
    return `{${entries
        .map(
            ([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`
        )
        .join(',')}}`
}

const CONFIG_FIELDS = [
    'rules',
    'trigger',
    'domainConfig',
    'deploymentConfig',
    'requireApproval',
] as const

/**
 * One item per differing full-config field, compared by stable stringify
 * and shown as that compact string. A field absent (`undefined`) on either
 * side was not read there — no item, so no equality is claimed for it.
 */
function configFieldItems(
    left: DiffEnvironmentConfig | null | undefined,
    right: DiffEnvironmentConfig | null | undefined
): EnvironmentDiffItem[] {
    const items: EnvironmentDiffItem[] = []
    for (const field of CONFIG_FIELDS) {
        const leftValue = left?.[field]
        const rightValue = right?.[field]
        if (leftValue === undefined || rightValue === undefined) continue
        const leftText = stableStringify(leftValue)
        const rightText = stableStringify(rightValue)
        if (leftText !== rightText) {
            items.push(item(field, leftText, rightText, null))
        }
    }
    return items
}

function configItems(
    left: DiffEnvironmentSummary,
    right: DiffEnvironmentSummary,
    leftConfig: DiffEnvironmentConfig | null | undefined,
    rightConfig: DiffEnvironmentConfig | null | undefined
): EnvironmentDiffItem[] {
    const items: EnvironmentDiffItem[] = []
    if (left.kind !== right.kind) {
        items.push(item('kind', left.kind, right.kind, null))
    }
    if (left.status !== right.status) {
        items.push(item('status', left.status, right.status, null))
    }
    if (left.paused !== right.paused) {
        items.push(
            item(
                'paused',
                left.paused ? 'paused' : 'active',
                right.paused ? 'paused' : 'active',
                null
            )
        )
    }
    if (
        left.description !== undefined &&
        right.description !== undefined &&
        (left.description ?? null) !== (right.description ?? null)
    ) {
        items.push(
            item('description', left.description, right.description, null)
        )
    }
    items.push(...configFieldItems(leftConfig, rightConfig))
    return items
}

function variableName(
    entry: DiffVariableEntry,
    serviceNameById: ReadonlyMap<string, string>
): string {
    if (entry.serviceId == null) return entry.key
    return `${serviceNameById.get(entry.serviceId) ?? entry.serviceId}:${entry.key}`
}

function variableKey(entry: DiffVariableEntry): string {
    return `${entry.serviceId ?? ''}:${entry.key}`
}

function variableGroups(
    leftEntries: readonly DiffVariableEntry[],
    rightEntries: readonly DiffVariableEntry[],
    serviceNameById: ReadonlyMap<string, string>,
    leftName: string,
    rightName: string
): { variables: EnvironmentDiffItem[]; secrets: EnvironmentDiffItem[] } {
    const leftByKey = new Map(leftEntries.map((e) => [variableKey(e), e]))
    const rightByKey = new Map(rightEntries.map((e) => [variableKey(e), e]))
    const keys = [...new Set([...leftByKey.keys(), ...rightByKey.keys()])]

    const variables: EnvironmentDiffItem[] = []
    const secrets: EnvironmentDiffItem[] = []

    for (const key of keys) {
        const left = leftByKey.get(key)
        const right = rightByKey.get(key)
        const anchor = left ?? right
        if (anchor === undefined) continue
        const name = variableName(anchor, serviceNameById)
        const leftIsSecret = left?.isSecret ?? false
        const rightIsSecret = right?.isSecret ?? false

        // A secret on either side is compared as a secret, never by value.
        if (leftIsSecret || rightIsSecret) {
            if (left !== undefined && right !== undefined) {
                if (leftIsSecret !== rightIsSecret) {
                    secrets.push(
                        item(
                            name,
                            leftIsSecret
                                ? secretDisplay(left)
                                : plainDisplay(left),
                            rightIsSecret
                                ? secretDisplay(right)
                                : plainDisplay(right),
                            'secret on one side only'
                        )
                    )
                    continue
                }
                const leftRef = secretNamedRef(left)
                const rightRef = secretNamedRef(right)
                if (leftRef !== null && rightRef !== null) {
                    if (leftRef !== rightRef) {
                        secrets.push(
                            item(
                                name,
                                secretDisplay(left),
                                secretDisplay(right),
                                'secret reference differs'
                            )
                        )
                    }
                    continue
                }
                secrets.push(
                    item(
                        name,
                        secretDisplay(left),
                        secretDisplay(right),
                        'present on both sides; secret material was not compared'
                    )
                )
                continue
            }
            secrets.push(
                item(
                    name,
                    left === undefined ? null : secretDisplay(left),
                    right === undefined ? null : secretDisplay(right),
                    left === undefined
                        ? `only in ${rightName}`
                        : `only in ${leftName}`
                )
            )
            continue
        }

        if (left === undefined || right === undefined) {
            variables.push(
                item(
                    name,
                    left === undefined ? null : plainDisplay(left),
                    right === undefined ? null : plainDisplay(right),
                    left === undefined
                        ? `only in ${rightName}`
                        : `only in ${leftName}`
                )
            )
            continue
        }

        const leftValue = plainDisplay(left)
        const rightValue = plainDisplay(right)
        if (leftValue !== rightValue) {
            variables.push(item(name, leftValue, rightValue, null))
        }
    }

    return { variables, secrets }
}

function linkGroups(
    links: readonly DiffServiceLink[],
    leftId: string,
    rightId: string,
    leftName: string,
    rightName: string
): { services: EnvironmentDiffItem[]; links: EnvironmentDiffItem[] } {
    const leftLinks = new Map(
        links
            .filter((link) => link.environmentId === leftId)
            .map((link) => [link.serviceId, link])
    )
    const rightLinks = new Map(
        links
            .filter((link) => link.environmentId === rightId)
            .map((link) => [link.serviceId, link])
    )
    const serviceIds = [...new Set([...leftLinks.keys(), ...rightLinks.keys()])]

    const services: EnvironmentDiffItem[] = []
    const linkItems: EnvironmentDiffItem[] = []

    for (const serviceId of serviceIds) {
        const left = leftLinks.get(serviceId)
        const right = rightLinks.get(serviceId)
        const anchor = left ?? right
        if (anchor === undefined) continue
        const name = anchor.serviceName
        if (left === undefined || right === undefined) {
            services.push(
                item(
                    name,
                    left === undefined ? null : 'linked',
                    right === undefined ? null : 'linked',
                    left === undefined
                        ? `only in ${rightName}`
                        : `only in ${leftName}`
                )
            )
            continue
        }
        if (left.isEnabled !== right.isEnabled) {
            linkItems.push(
                item(
                    name,
                    left.isEnabled ? 'enabled' : 'disabled',
                    right.isEnabled ? 'enabled' : 'disabled',
                    'enabled state differs'
                )
            )
        }
        if (
            stableStringify(left.overrides) !== stableStringify(right.overrides)
        ) {
            linkItems.push(
                item(
                    name,
                    left.overrides === null ? 'no overrides' : 'overrides set',
                    right.overrides === null ? 'no overrides' : 'overrides set',
                    'overrides differ'
                )
            )
        }
    }

    return { services, links: linkItems }
}

/**
 * Diff two environments from reads that already succeeded (or, for a null
 * list, honestly did not). Group order is fixed; items are name-sorted;
 * every group's `count` is its items' length.
 */
export function diffEnvironments(input: DiffInputs): EnvironmentDiff {
    const groupsByKind = new Map<
        EnvironmentDiffGroup['kind'],
        EnvironmentDiffGroup
    >()
    groupsByKind.set(
        'config',
        group(
            'config',
            configItems(
                input.left,
                input.right,
                input.leftConfig,
                input.rightConfig
            )
        )
    )

    const serviceNameById = new Map<string, string>()
    if (input.links !== null) {
        for (const link of input.links) {
            serviceNameById.set(link.serviceId, link.serviceName)
        }
    }

    if (input.leftVariables !== null && input.rightVariables !== null) {
        const { variables, secrets } = variableGroups(
            input.leftVariables,
            input.rightVariables,
            serviceNameById,
            input.left.name,
            input.right.name
        )
        groupsByKind.set('variables', group('variables', variables))
        groupsByKind.set('secrets', group('secrets', secrets))
    }

    if (input.links !== null) {
        const { services, links } = linkGroups(
            input.links,
            input.left.id,
            input.right.id,
            input.left.name,
            input.right.name
        )
        groupsByKind.set('services', group('services', services))
        groupsByKind.set('links', group('links', links))
    }

    return {
        left: {
            id: input.left.id,
            name: input.left.name,
            kind: input.left.kind,
            status: input.left.status,
            paused: input.left.paused,
        },
        right: {
            id: input.right.id,
            name: input.right.name,
            kind: input.right.kind,
            status: input.right.status,
            paused: input.right.paused,
        },
        groups: GROUP_ORDER.flatMap((kind) => {
            const found = groupsByKind.get(kind)
            return found === undefined ? [] : [found]
        }),
        unavailable: [...input.unavailable],
        generatedAt: input.generatedAt,
    }
}
