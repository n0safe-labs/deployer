import { dataWords, accessWords } from '../resolve'
import { ACCESS_LABEL } from '../types'

import type { Choice } from './fields'
import type { Access, EnvRef, EnvironmentKind, NamespaceBy, PreviewProvides, PreviewStatus, Resolution } from '../types'
import type { Tone } from '@deployer/ui/dashboard'

/** Plain words for the model's enums, and one-line summaries used in headers. */

export const ACCESSES: readonly Access[] = ['read-only', 'read-write', 'namespaced']

export const ACCESS_CHOICES: readonly Choice<Access>[] = ACCESSES.map((access) => ({ value: access, label: ACCESS_LABEL[access] }))

export const NAMESPACE_LABEL: Record<NamespaceBy, string> = {
    schema: 'A schema',
    database: 'A database',
    prefix: 'A key prefix',
    topic: 'A topic',
    'bucket-prefix': 'A bucket prefix',
    tenant: 'A tenant',
}

export const NAMESPACES: readonly NamespaceBy[] = ['schema', 'database', 'prefix', 'topic', 'bucket-prefix', 'tenant']

export const NAMESPACE_CHOICES: readonly Choice<NamespaceBy>[] = NAMESPACES.map((entry) => ({ value: entry, label: NAMESPACE_LABEL[entry] }))

export const KIND_LABEL: Record<EnvironmentKind, string> = {
    production: 'Production',
    staging: 'Staging',
    development: 'Development',
    custom: 'Custom',
}

export const SHARED_KINDS: readonly EnvironmentKind[] = ['production', 'staging', 'development']

export function envChoices(environments: readonly EnvRef[]): Choice<string>[] {
    return environments.map((env) => ({ value: env.id, label: `${env.name} (${env.kind})` }))
}

export function envName(environments: readonly EnvRef[], id: string): string {
    return environments.find((env) => env.id === id)?.name ?? id
}

export const STATUS_WORDS: Record<PreviewStatus, { tone: Tone; word: string }> = {
    planned: { tone: 'idle', word: 'Planned' },
    'awaiting-approval': { tone: 'idle', word: 'Waiting for approval' },
    building: { tone: 'motion', word: 'Building' },
    live: { tone: 'live', word: 'Live' },
    sleeping: { tone: 'idle', word: 'Asleep' },
    paused: { tone: 'idle', word: 'Paused' },
    degraded: { tone: 'fault', word: 'Degraded' },
    failed: { tone: 'fault', word: 'Failed' },
    destroying: { tone: 'motion', word: 'Being removed' },
}

/** One sentence for a resolution, for the header of a rule. */
export function resolutionSummary(resolution: Resolution, environments: readonly EnvRef[]): string {
    switch (resolution.kind) {
        case 'baseline':
            return `the one in the baseline, with ${accessWords(resolution.access, resolution.namespace)}`
        case 'environment':
            return `the one in ${envName(environments, resolution.environmentId)}, with ${accessWords(resolution.access, resolution.namespace)}`
        case 'peer':
            return `the preview from the same change, otherwise ${resolutionSummary(resolution.fallback, environments)}`
        case 'own':
            return `its own copy, ${dataWords(resolution.data)}`
        case 'stub':
            return `the stub “${resolution.stubId}”`
        case 'external':
            return resolution.url === '' ? 'an outside sandbox' : resolution.url
        case 'deny':
            return 'refused: the preview does not start'
    }
}

/** What a service lets previews do with it, as short lines. */
export function providesLines(provides: PreviewProvides): string[] {
    const lines: string[] = []
    lines.push(provides.peer ? 'Another preview of the same change can use its preview.' : 'Its preview is not offered to other previews.')
    lines.push(provides.own ? 'A preview may take its own copy.' : 'No dedicated copies.')
    for (const kind of SHARED_KINDS) {
        const access = provides.shared.find((entry) => entry.environmentKind === kind)?.access ?? []
        lines.push(
            access.length === 0
                ? `${KIND_LABEL[kind]}: previews cannot use it.`
                : `${KIND_LABEL[kind]}: ${access.map((entry) => ACCESS_LABEL[entry].toLowerCase()).join(', ')}.`
        )
    }
    if (provides.namespaceBy !== null) lines.push(`Isolation inside it: ${NAMESPACE_LABEL[provides.namespaceBy].toLowerCase()} per preview.`)
    return lines
}
