import { semverCompare } from './compat'
import { ExtensionRefused } from './errors'
import { EXTENSION_KINDS, type ContributionKind } from './kinds'

import type { ExtensionManifest } from './manifest'

/** Install shape the pure resolver operates on; a manifest is already verified/parsed. */
export type InstalledExtension = {
    readonly installId: string
    readonly manifest: ExtensionManifest
    readonly enabled: boolean
    readonly converged: boolean
    readonly config?: Readonly<Record<string, unknown>>
}

/** Doc 23 §3.1 EnabledInstall shape (manifest already joined by the caller). */
export type EnabledInstall = {
    readonly installId: string
    readonly extensionId: string
    readonly version: string
    readonly config: Readonly<Record<string, unknown>>
}

export type ResolvedContribution = {
    readonly kind: ContributionKind
    readonly extensionId: string
    readonly version: string
    readonly installId: string
    /** The contribution's own id; CLI commands use their command name. */
    readonly id: string
    /** Deploy hook order or middleware phase; 0 for other kinds. */
    readonly order: number
    readonly origin: 'core' | 'extension'
}

export type Shadowed = {
    readonly kind: ContributionKind
    readonly id: string
    readonly winner: { readonly extensionId: string; readonly version: string }
    readonly loser: { readonly extensionId: string; readonly version: string }
}

export type ResolveContributionsResult = {
    readonly contributions: readonly ResolvedContribution[]
    readonly shadowed: readonly Shadowed[]
    readonly refused: readonly ExtensionRefused[]
}

type ContributionOwner = {
    readonly extensionId: string
    readonly version: string
    readonly installId: string
}

function contribution(
    kind: ContributionKind,
    id: string,
    order: number,
    owner: ContributionOwner
): ResolvedContribution {
    return {
        kind,
        extensionId: owner.extensionId,
        version: owner.version,
        installId: owner.installId,
        id,
        order,
        origin: 'extension',
    }
}

function collectContributions(
    install: InstalledExtension
): ResolvedContribution[] {
    const { manifest } = install
    const owner: ContributionOwner = {
        extensionId: manifest.id,
        version: manifest.version,
        installId: install.installId,
    }
    const { contributions } = manifest
    const out: ResolvedContribution[] = []
    for (const item of contributions.builders) {
        out.push(contribution('builder', item.id, 0, owner))
    }
    for (const item of contributions.runners) {
        out.push(contribution('runner', item.id, 0, owner))
    }
    for (const item of contributions.triggerSources) {
        out.push(contribution('trigger-source', item.id, 0, owner))
    }
    for (const item of contributions.deployHooks) {
        out.push(contribution('deploy-hook', item.id, item.order, owner))
    }
    for (const item of contributions.notificationChannels) {
        out.push(contribution('notification-channel', item.id, 0, owner))
    }
    for (const item of contributions.middlewareKinds) {
        out.push(contribution('middleware-kind', item.id, item.phase, owner))
    }
    for (const item of contributions.settingsFieldKinds) {
        out.push(contribution('settings-field-kind', item.id, 0, owner))
    }
    for (const item of contributions.settingsOptionSources) {
        out.push(contribution('settings-option-source', item.id, 0, owner))
    }
    for (const item of contributions.providers) {
        out.push(contribution('provider', item.id, 0, owner))
    }
    for (const item of contributions.panels) {
        out.push(contribution('dashboard-panel', item.id, 0, owner))
    }
    for (const item of contributions.cliCommands) {
        out.push(contribution('cli-command', item.name, 0, owner))
    }
    return out
}

const KIND_ORDER = new Map<ContributionKind, number>(
    EXTENSION_KINDS.map((kind, index) => [kind, index])
)

function compareStrings(a: string, b: string): number {
    if (a === b) return 0
    return a < b ? -1 : 1
}

function compareVersions(a: string, b: string): number {
    try {
        return semverCompare(a, b)
    } catch {
        return compareStrings(a, b)
    }
}

/**
 * Doc 23 §6.7: between extensions higher semver wins, then higher install id lexicographically.
 * Returns negative when `a` beats `b`.
 */
function compareWinner(
    a: ResolvedContribution,
    b: ResolvedContribution
): number {
    const versionOrder = compareVersions(a.version, b.version)
    if (versionOrder !== 0) return -versionOrder
    const installOrder = compareStrings(a.installId, b.installId)
    if (installOrder !== 0) return -installOrder
    return compareStrings(a.extensionId, b.extensionId)
}

function compareResolved(
    a: ResolvedContribution,
    b: ResolvedContribution
): number {
    const kindOrder =
        (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0)
    if (kindOrder !== 0) return kindOrder
    if (a.kind === 'deploy-hook' || a.kind === 'middleware-kind') {
        const order = a.order - b.order
        if (order !== 0) return order
        const idOrder = compareStrings(a.id, b.id)
        if (idOrder !== 0) return idOrder
        return compareStrings(a.extensionId, b.extensionId)
    }
    const extensionOrder = compareStrings(a.extensionId, b.extensionId)
    if (extensionOrder !== 0) return extensionOrder
    const idOrder = compareStrings(a.id, b.id)
    if (idOrder !== 0) return idOrder
    return compareStrings(a.installId, b.installId)
}

function compareShadowed(a: Shadowed, b: Shadowed): number {
    const kindOrder =
        (KIND_ORDER.get(a.kind) ?? 0) - (KIND_ORDER.get(b.kind) ?? 0)
    if (kindOrder !== 0) return kindOrder
    const idOrder = compareStrings(a.id, b.id)
    if (idOrder !== 0) return idOrder
    const loserExtension = compareStrings(
        a.loser.extensionId,
        b.loser.extensionId
    )
    if (loserExtension !== 0) return loserExtension
    return compareStrings(a.loser.version, b.loser.version)
}

/**
 * Pure resolution over installs: disabled installs are absent, enabled-but-not-converged installs
 * are refused with `not-converged`, and duplicates within a kind+id are resolved deterministically
 * (higher semver, then higher install id; the loser is reported in `shadowed`).
 */
export function resolveContributions(
    installs: readonly InstalledExtension[]
): ResolveContributionsResult {
    const refused: ExtensionRefused[] = []
    const groups = new Map<string, ResolvedContribution[]>()

    for (const install of installs) {
        if (!install.enabled) continue
        if (!install.converged) {
            refused.push(
                new ExtensionRefused('not-converged', {
                    extensionId: install.manifest.id,
                    detail: `install ${install.installId} is enabled but not converged`,
                })
            )
            continue
        }
        for (const item of collectContributions(install)) {
            const key = `${item.kind}\u0000${item.id}`
            const group = groups.get(key)
            if (group === undefined) {
                groups.set(key, [item])
            } else {
                group.push(item)
            }
        }
    }

    const active: ResolvedContribution[] = []
    const shadowed: Shadowed[] = []
    for (const group of groups.values()) {
        if (group.length === 1) {
            const [only] = group
            if (only !== undefined) active.push(only)
            continue
        }
        const sorted = [...group].sort(compareWinner)
        const [winner, ...losers] = sorted
        if (winner === undefined) continue
        active.push(winner)
        for (const loser of losers) {
            shadowed.push({
                kind: winner.kind,
                id: winner.id,
                winner: {
                    extensionId: winner.extensionId,
                    version: winner.version,
                },
                loser: {
                    extensionId: loser.extensionId,
                    version: loser.version,
                },
            })
        }
    }

    active.sort(compareResolved)
    shadowed.sort(compareShadowed)
    return { contributions: active, shadowed, refused }
}
