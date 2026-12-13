import {
    describeBuilder,
    describeSource,
    describeTrigger,
    imageRefOf,
    needsBuild,
} from '../../source/model'
import { describeRunner } from '../../source/models/runner'

import { EXPOSURE_LABEL, primitiveInfo, type Exposure } from '../core/types'

import type { ComponentDraft, LinkDraft } from './create-draft'

/**
 * "How this service works", as one readable document.
 *
 * Provider, builder, runner, ports and wires are separate declarations spread over several
 * sections of the form. This puts them back together in the order a release goes through them,
 * per component, so the person can read what they are about to create the way they would read a
 * manifest, and so a reviewer can see the whole service without opening five panels.
 */

export type Tier = 'critical' | 'standard' | 'best-effort'

export const TIERS: readonly { value: Tier; label: string; hint: string }[] = [
    {
        value: 'critical',
        label: 'Critical',
        hint: 'An outage pages someone. Deployments to production need approval.',
    },
    {
        value: 'standard',
        label: 'Standard',
        hint: 'An outage is fixed in working hours.',
    },
    {
        value: 'best-effort',
        label: 'Best effort',
        hint: 'Internal or experimental. Nobody is paged.',
    },
]

export interface ManifestInput {
    name: string
    scope: 'project' | 'global'
    environments: readonly string[]
    tier: Tier
    owner: string
    drafts: readonly ComponentDraft[]
    links: readonly LinkDraft[]
    dependencies: readonly { name: string; envVar: string | null }[]
}

function quote(text: string): string {
    return /^[A-Za-z0-9_./@:+-][A-Za-z0-9_./@:+ ,()-]*$/.test(text) &&
        !text.endsWith(' ')
        ? text
        : JSON.stringify(text)
}

function copies(draft: ComponentDraft): string {
    const runsToCompletion =
        draft.runner.kind === 'schedule' || draft.runner.kind === 'job'
    if (runsToCompletion)
        return draft.runner.kind === 'schedule'
            ? 'on its schedule'
            : 'when started'
    if (draft.runner.kind === 'daemon') return 'one per node'
    const count = Number(draft.replicas)
    return `${draft.replicas} (${draft.placement}, ${draft.rollout})${count === 0 ? ', stopped' : ''}`
}

export function renderManifest(input: ManifestInput): string {
    const out: string[] = []
    out.push(`service: ${quote(input.name === '' ? '(unnamed)' : input.name)}`)
    out.push(
        `scope: ${input.scope === 'global' ? 'shared with other projects' : 'this project'}`
    )
    if (input.scope === 'project')
        out.push(`environments: [${input.environments.map(quote).join(', ')}]`)
    out.push(`tier: ${input.tier}`)
    if (input.owner.trim() !== '')
        out.push(`owner: ${quote(input.owner.trim())}`)
    out.push('components:')
    for (const draft of input.drafts) {
        const info = primitiveInfo(draft.primitive)
        out.push(`  ${draft.name === '' ? '(unnamed)' : draft.name}:`)
        out.push(`    is: ${info.label.toLowerCase()}`)
        out.push(`    provider: ${quote(describeSource(draft.source))}`)
        out.push(
            `    release: ${quote(describeTrigger(draft.source).toLowerCase())}`
        )
        out.push(
            `    builder: ${quote(needsBuild(draft.source) ? describeBuilder(draft.build, draft.source) : `none, pulls ${imageRefOf(draft.source) ?? ''}`)}`
        )
        out.push(`    runner: ${quote(describeRunner(draft.runner))}`)
        out.push(`    copies: ${quote(copies(draft))}`)
        const release = draft.source.release
        if (release !== undefined) {
            if (
                release.mode === 'rules' &&
                release.rules.some((rule) => rule.enabled)
            ) {
                out.push('    rules:')
                for (const rule of release.rules.filter(
                    (entry) => entry.enabled
                )) {
                    const target =
                        rule.branch.trim() !== ''
                            ? rule.branch.trim()
                            : rule.tag.trim()
                    const where =
                        target === '' ? rule.event : `${rule.event} ${target}`
                    out.push(
                        `      - ${quote(`${rule.name.trim() === '' ? rule.event : rule.name.trim()}: ${where}, then ${rule.action}${rule.environment.trim() === '' ? '' : ` to ${rule.environment.trim()}`}`)}`
                    )
                }
            }
            const hooks = release.webhooks.filter((hook) => hook.enabled)
            if (hooks.length > 0)
                out.push(
                    `    webhooks: ${quote(hooks.map((hook) => hook.name.trim() || 'unnamed').join(', '))}`
                )
            if (
                release.scripts.before.trim() !== '' ||
                release.scripts.after.trim() !== '' ||
                release.scripts.onFailure.trim() !== ''
            )
                out.push('    deploy-scripts: set')
            if (release.concurrency !== 'allow')
                out.push(`    concurrent-releases: ${release.concurrency}`)
            if (release.requireApproval) out.push('    approval: required')
        }
        if (draft.runner.command.trim() !== '')
            out.push(`    command: ${quote(draft.runner.command.trim())}`)
        if (draft.ports.length > 0) {
            out.push('    ports:')
            for (const port of draft.ports)
                out.push(
                    `      - ${quote(`${port.name} ${String(port.number)}/${port.protocol} to ${EXPOSURE_LABEL[port.exposure].toLowerCase()}`)}`
                )
        }
        if (draft.runner.volumes.length > 0) {
            out.push('    volumes:')
            for (const volume of draft.runner.volumes)
                out.push(
                    `      - ${quote(`${volume.mountPath}, ${String(volume.sizeGiB)} GiB${volume.persistent ? ', kept' : ', scratch'}`)}`
                )
        }
        const reaches = input.links.filter(
            (link) => link.enabled && link.from === draft.name
        )
        if (reaches.length > 0) {
            out.push('    reaches:')
            for (const link of reaches)
                out.push(
                    `      - ${quote(`${link.to} as ${link.alias}${link.envVar.trim() === '' ? '' : ` (${link.envVar.trim()})`}`)}`
                )
        }
    }
    const order: Exposure[] = ['public', 'global', 'project']
    const exposed = input.drafts.flatMap((draft) =>
        draft.ports
            .filter((port) => order.includes(port.exposure))
            .map((port) => ({ draft, port }))
    )
    out.push('exposes:')
    if (exposed.length === 0) out.push('  - nothing outside the service')
    for (const entry of exposed)
        out.push(
            `  - ${quote(`${entry.draft.name}.${entry.port.name} ${String(entry.port.number)} to ${EXPOSURE_LABEL[entry.port.exposure].toLowerCase()}`)}`
        )
    if (input.dependencies.length > 0) {
        out.push('depends on:')
        for (const dependency of input.dependencies)
            out.push(
                `  - ${quote(`${dependency.name}${dependency.envVar === null || dependency.envVar === '' ? '' : ` (${dependency.envVar})`}`)}`
            )
    }
    return out.join('\n')
}
