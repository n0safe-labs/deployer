'use client'

import { useMemo } from 'react'

import { visibleEnvironments } from '@/domains/tree/environments'
import { useTree } from '@/domains/tree/store'
import { useMockMutation } from '@/mocks/use-mock'

import { hashString } from './route'
import { topologyStore } from './store'
import {
    addBinding,
    addPolicy,
    declareTool,
    installTool,
    removeBinding,
    removeCustomTool,
    removePolicy,
    uninstallTool,
    updateBinding,
    updateNetwork,
    updatePolicy,
    updatePort,
    updateToolInstall,
} from './state'
import { EVERY_SERVICE } from './types'

import type { EnvKind } from '@/domains/infra/types'
import type { ProjectTopologyState } from './seed'
import type { Binding, NetworkPolicy, PortDecl, ProjectNetwork, ServiceTopology, ToolDecl, ToolInstall } from './types'

/**
 * Hooks and pure helpers shared by the Network and Tools screens: the project's real
 * environments, the mutations (every one goes through a pure reducer in `state.ts`), and the
 * words the screens use for environments, crossings and addresses.
 */

// ── environments ─────────────────────────────────────────────────────────────

export interface ProjectEnv {
    id: string
    name: string
    kind: EnvKind
}

/** The real environment rows, classified the way the infrastructure graph classifies them. */
export function classifyEnvironments(rows: readonly { id: string; name: string; slug: string; kind: string }[]): ProjectEnv[] {
    // Previews are a mode of a service now, not environments: only real environments are listed.
    return rows.filter((row) => row.kind !== 'preview' && row.kind !== 'ephemeral').map((row) => {
        const text = `${row.slug} ${row.name}`
        let kind: EnvKind
        if (/prod|live/i.test(text)) kind = 'production'
        else if (/stag|qa|test|pre-?prod/i.test(text)) kind = 'staging'
        else if (/dev/i.test(text)) kind = 'development'
        else kind = 'custom'
        return { id: row.id, name: row.name, kind }
    })
}

export function useProjectEnvironments(projectId: string) {
    const { state, ready } = useTree()
    const group = state.groups.find((entry) => entry.projectId === projectId)
    const environments = useMemo<ProjectEnv[]>(
        () => (group === undefined ? [] : visibleEnvironments(state, group.id).map((environment) => ({ id: environment.declarationIds[0] ?? environment.name, name: environment.name, kind: environment.kind as EnvKind }))),
        [group, state]
    )
    return { environments, isPending: !ready, isError: false }
}

export function envName(id: string | null | undefined, environments: readonly ProjectEnv[]): string | null {
    if (id === null || id === undefined) return null
    return environments.find((env) => env.id === id)?.name ?? 'An environment that was removed'
}

/** `Production → Production`, `All environments → Same as the consumer`: the way a binding's environments read. */
export function bindingEnvWords(binding: Pick<Binding, 'consumerEnvId' | 'providerEnvId'>, environments: readonly ProjectEnv[]): string {
    const consumer = envName(binding.consumerEnvId, environments) ?? 'All environments'
    const provider = envName(binding.providerEnvId, environments) ?? 'Same environment'
    return `${consumer} → ${provider}`
}

export interface BindingRisk {
    severity: 'warn' | 'danger'
    title: string
    detail: string
}

/**
 * The same boundary rules as `infra/findings.ts`, applied to one binding before it is drawn: a
 * preview must never reach production, production must not depend on anything else, staging
 * reading production deserves a look. Only an EXPLICIT provider environment can cross; "same as
 * the consumer" never does.
 */
export function bindingRisk(binding: Pick<Binding, 'consumerEnvId' | 'providerEnvId'>, environments: readonly ProjectEnv[]): BindingRisk | null {
    const providerId = binding.providerEnvId ?? null
    if (providerId === null) return null
    const provider = environments.find((env) => env.id === providerId)
    if (!provider) return null
    const consumers = binding.consumerEnvId ? environments.filter((env) => env.id === binding.consumerEnvId) : environments
    let found: BindingRisk | null = null
    for (const consumer of consumers) {
        if (consumer.id === provider.id) continue
        if (consumer.kind === 'production' && provider.kind !== 'production') {
            found = { severity: 'danger', title: 'Production depends on a non-production service', detail: `${consumer.name} would need ${provider.name}. When that is torn down or changed, production breaks.` }
        } else if (!found && consumer.kind === 'staging' && provider.kind === 'production') {
            found = { severity: 'warn', title: 'Staging reads production', detail: `${consumer.name} would depend on ${provider.name}. Check that staging only reads, and that its data is allowed to leave production.` }
        }
    }
    return found
}

// ── addresses ────────────────────────────────────────────────────────────────

function ipv4ToInt(ip: string): number | null {
    const parts = ip.split('.')
    if (parts.length !== 4) return null
    let value = 0
    for (const part of parts) {
        const number = Number(part)
        if (!Number.isInteger(number) || number < 0 || number > 255) return null
        value = value * 256 + number
    }
    return value
}

function intToIpv4(value: number): string {
    return [Math.floor(value / 16_777_216) % 256, Math.floor(value / 65_536) % 256, Math.floor(value / 256) % 256, value % 256].map(String).join('.')
}

export interface IpPlanRow {
    id: string
    serviceId: string
    service: string
    role: 'Service address' | 'Replica'
    replica: number | null
    ip: string
}

export interface IpPlan {
    rows: IpPlanRow[]
    capacity: number
    used: number
    /** The CIDR is unreadable or too small to hold every address. */
    problem: string | null
}

/**
 * A deterministic mock address for each service and replica, handed out in name order from the
 * tenth host of the project CIDR (the first ones stay free for the gateway and DNS). The same
 * topology always yields the same plan; a real network would assign these.
 */
export function ipPlan(cidr: string, services: readonly Pick<ServiceTopology, 'serviceId' | 'name' | 'replicas'>[]): IpPlan {
    const [base = '', bitsText] = cidr.trim().split('/')
    const baseInt = ipv4ToInt(base)
    const bits = bitsText === undefined ? 32 : Number(bitsText)
    if (baseInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return { rows: [], capacity: 0, used: 0, problem: 'The project network range is not a valid address block.' }
    const block = 2 ** (32 - bits)
    const start = Math.floor(baseInt / block) * block
    const capacity = Math.max(0, block - 2)
    const rows: IpPlanRow[] = []
    let next = 10
    let problem: string | null = null
    for (const service of [...services].sort((a, b) => a.name.localeCompare(b.name))) {
        const wanted: { role: IpPlanRow['role']; replica: number | null }[] = [{ role: 'Service address', replica: null }]
        for (let replica = 0; replica < service.replicas; replica += 1) wanted.push({ role: 'Replica', replica })
        for (const entry of wanted) {
            if (next >= block - 1) {
                problem = `The range ${cidr} is too small for every replica. Use a larger block.`
                break
            }
            rows.push({ id: `${service.serviceId}:${entry.replica === null ? 'vip' : String(entry.replica)}`, serviceId: service.serviceId, service: service.name, role: entry.role, replica: entry.replica, ip: intToIpv4(start + next) })
            next += 1
        }
    }
    return { rows, capacity, used: rows.length, problem }
}

/** A stable pseudo-random-looking number for a mock, so a screen does not jump between renders. */
export function stableNumber(seed: string, modulo: number): number {
    return hashString(seed) % modulo
}

// ── mutations ────────────────────────────────────────────────────────────────

type Change = (state: ProjectTopologyState) => ProjectTopologyState

function useChange<V>(projectId: string, label: string, success: string | ((variables: V) => string), change: (variables: V) => Change) {
    return useMockMutation<V>({
        label,
        success: typeof success === 'function' ? (_data, variables) => success(variables) : success,
        run: (variables) => {
            topologyStore(projectId).update(change(variables))
        },
    })
}

export type BindingInput = Omit<Binding, 'id' | 'createdAt'>

export function useBindingActions(projectId: string) {
    const save = useChange<{ id: string | null; data: BindingInput }>(
        projectId,
        'Save binding',
        (v) => (v.id === null ? 'Binding added' : 'Binding saved'),
        (v) => (state) => (v.id === null ? addBinding(state, v.data) : updateBinding(state, v.id, v.data))
    )
    const remove = useChange<string>(projectId, 'Remove binding', 'Binding removed', (id) => (state) => removeBinding(state, id))
    const bulk = useChange<{ consumerIds: string[]; data: Omit<BindingInput, 'consumerId'> }>(
        projectId,
        'Bind services',
        (v) => `${String(v.consumerIds.length)} ${v.consumerIds.length === 1 ? 'service' : 'services'} bound`,
        (v) => (state) => v.consumerIds.reduce((current, consumerId) => addBinding(current, { ...v.data, consumerId }), state)
    )
    const grants = useChange<{ id: string; grantedProjects: string[] }>(
        projectId,
        'Update grants',
        'Grants updated',
        (v) => (state) => updateBinding(state, v.id, { grantedProjects: v.grantedProjects })
    )
    return { save, remove, bulk, grants }
}

export function usePolicyActions(projectId: string) {
    const save = useChange<{ id: string | null; data: Omit<NetworkPolicy, 'id'> }>(
        projectId,
        'Save policy',
        (v) => (v.id === null ? 'Policy added' : 'Policy saved'),
        (v) => (state) => (v.id === null ? addPolicy(state, v.data) : updatePolicy(state, v.id, v.data))
    )
    const toggle = useChange<{ id: string; enabled: boolean }>(
        projectId,
        'Change policy',
        (v) => (v.enabled ? 'Policy enabled' : 'Policy disabled'),
        (v) => (state) => updatePolicy(state, v.id, { enabled: v.enabled })
    )
    const remove = useChange<string>(projectId, 'Remove policy', 'Policy removed', (id) => (state) => removePolicy(state, id))
    return { save, toggle, remove }
}

export function useNetworkSettings(projectId: string) {
    return useChange<Partial<Omit<ProjectNetwork, 'projectId' | 'policies'>>>(projectId, 'Save network settings', 'Network settings saved', (patch) => (state) => updateNetwork(state, patch))
}

export function usePortFix(projectId: string) {
    return useChange<{ serviceId: string; portId: string; patch: Partial<Omit<PortDecl, 'id' | 'processId'>>; done: string }>(
        projectId,
        'Fix port',
        (v) => v.done,
        (v) => (state) => updatePort(state, v.serviceId, v.portId, v.patch)
    )
}

export type InstallInput = Omit<ToolInstall, 'id' | 'createdAt' | 'projectId'>

export function useToolActions(projectId: string) {
    const attach = useChange<InstallInput>(projectId, 'Attach tool', 'Tool attached', (install) => (state) => installTool(state, install))
    const attachMany = useChange<InstallInput[]>(
        projectId,
        'Attach tools',
        (v) => `${String(v.length)} ${v.length === 1 ? 'tool' : 'tools'} attached`,
        (installs) => (state) => installs.reduce((current, install) => installTool(current, install), state)
    )
    const toggle = useChange<{ id: string; enabled: boolean }>(
        projectId,
        'Change tool',
        (v) => (v.enabled ? 'Tool enabled' : 'Tool disabled'),
        (v) => (state) => updateToolInstall(state, v.id, { enabled: v.enabled })
    )
    const detach = useChange<{ id: string; targets: string[] }>(projectId, 'Detach tool', 'Tool detached', (v) => (state) => updateToolInstall(state, v.id, { targets: v.targets }))
    const uninstall = useChange<string>(projectId, 'Uninstall tool', 'Tool uninstalled', (id) => (state) => uninstallTool(state, id))
    const declare = useChange<Omit<ToolDecl, 'id'>>(projectId, 'Declare tool', 'Tool declared', (tool) => (state) => declareTool(state, tool))
    const removeCustom = useChange<string>(projectId, 'Remove tool', 'Tool removed', (id) => (state) => removeCustomTool(state, id))
    return { attach, attachMany, toggle, detach, uninstall, declare, removeCustom }
}

/** Every service of the project as a select list, with the wildcard first when `includeEvery` is set. */
export function serviceOptions(services: readonly ServiceTopology[], includeEvery = false): { value: string; label: string }[] {
    const options = services.map((service) => ({ value: service.serviceId, label: service.name }))
    return includeEvery ? [{ value: EVERY_SERVICE, label: 'Every service' }, ...options] : options
}
