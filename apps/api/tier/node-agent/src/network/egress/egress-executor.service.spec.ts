import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    resolveWorkloadEgress,
    workloadEgressLabels,
    workloadEgressPolicy,
} from '@deployer/node-agent-contracts/node/egress-rules'

import {
    DockerEngine,
    type DockerEngineShape,
} from '../doors/docker-engine/docker-engine'
import { HostCommands, type CommandResult } from '../host-commands.port'

import { EgressExecutor } from './egress-executor.service'

const boundarySubnet = '10.20.0.0/16'
const platformSubnet = '10.10.0.0/24'

const policyFor = (mode: 'platform' | 'static' | 'none', service = 'web') => {
    const plan = resolveWorkloadEgress({
        mode,
        serviceName: service,
        boundaryId: 'project-1',
        networkName: 'deployer-project-1',
        boundaryNetworkName: 'deployer-project-1',
        platformNetworkName: 'deployer-platform-overlay',
        boundarySubnet,
        platformSubnet,
        staticDestinations: ['203.0.113.0/24'],
    })
    return workloadEgressPolicy(plan)
}

type Call = { readonly command: string; readonly argv: readonly string[] }

/** A tiny iptables model: enough to prove idempotence, jumps and read-back without a kernel. */
class FakeIptables {
    readonly chains = new Map<string, string[]>()
    dockerUser: string[] = []
    readonly calls: Call[] = []
    missingBinary = false
    permissionDenied = false

    run(command: string, argv: readonly string[]): CommandResult {
        this.calls.push({ command, argv })
        const base: CommandResult = {
            code: 0,
            stdout: '',
            stderr: '',
        }
        if (command !== 'iptables') {
            return { ...base, code: 127, stderr: 'not found' }
        }
        if (this.missingBinary) {
            return { ...base, code: 127, stderr: 'not found' }
        }
        if (this.permissionDenied) {
            return {
                ...base,
                code: 4,
                stderr: 'Permission denied (you must be root)',
            }
        }
        const args = argv[0] === '-w' ? argv.slice(2) : argv
        const [verb, first, ...rest] = args
        if (verb === '-S' && first === 'DOCKER-USER') {
            return {
                ...base,
                stdout: ['-N DOCKER-USER', ...this.dockerUser].join('\n'),
            }
        }
        if (verb === '-S' && first !== undefined) {
            const rules = this.chains.get(first)
            return rules === undefined
                ? {
                      ...base,
                      code: 1,
                      stderr: 'No chain/target/match by that name',
                  }
                : {
                      ...base,
                      stdout: [`-N ${first}`, ...rules].join('\n'),
                  }
        }
        if (verb === '-t' && first === 'nat') {
            return base
        }
        if (verb === '-N' && first !== undefined) {
            if (this.chains.has(first)) {
                return { ...base, code: 1, stderr: 'Chain already exists' }
            }
            this.chains.set(first, [])
            return base
        }
        if (verb === '-F' && first !== undefined) {
            const rules = this.chains.get(first)
            if (rules === undefined) {
                return { ...base, code: 1, stderr: 'No chain' }
            }
            rules.length = 0
            return base
        }
        if (verb === '-X' && first !== undefined) {
            if (!this.chains.has(first)) {
                return { ...base, code: 1, stderr: 'No chain' }
            }
            this.chains.delete(first)
            return base
        }
        if (verb === '-A' && first !== undefined) {
            const rules = this.chains.get(first)
            if (rules === undefined) {
                return { ...base, code: 1, stderr: 'No chain' }
            }
            rules.push(['-A', first, ...rest].join(' '))
            return base
        }
        if (verb === '-I' && first === 'DOCKER-USER') {
            const rule = ['-A', 'DOCKER-USER', ...rest.slice(1)].join(' ')
            this.dockerUser.unshift(rule)
            return base
        }
        if (verb === '-C' && first === 'DOCKER-USER') {
            const rule = ['-A', 'DOCKER-USER', ...rest].join(' ')
            return this.dockerUser.includes(rule)
                ? base
                : { ...base, code: 1, stderr: 'Bad rule' }
        }
        if (verb === '-C' && first !== undefined) {
            const rule = ['-A', first, ...rest].join(' ')
            return this.chains.get(first)?.includes(rule) === true
                ? base
                : { ...base, code: 1, stderr: 'Bad rule' }
        }
        if (verb === '-D' && first === 'DOCKER-USER') {
            const rule = ['-A', 'DOCKER-USER', ...rest].join(' ')
            const index = this.dockerUser.indexOf(rule)
            if (index === -1) {
                return { ...base, code: 1, stderr: 'Bad rule' }
            }
            this.dockerUser.splice(index, 1)
            return base
        }
        return { ...base, code: 1, stderr: 'unsupported fake command' }
    }

    /** `iptables-restore --noflush`: replace the named user chains in one call. */
    restore(
        command: string,
        argv: readonly string[],
        input: string
    ): CommandResult {
        this.calls.push({ command, argv })
        const base: CommandResult = { code: 0, stdout: '', stderr: '' }
        if (command !== 'iptables-restore') {
            return { ...base, code: 127, stderr: 'not found' }
        }
        for (const raw of input.split('\n')) {
            const line = raw.trim()
            if (line === '' || line.startsWith('*') || line === 'COMMIT') {
                continue
            }
            if (line.startsWith(':')) {
                const name = line.slice(1).split(' ')[0]
                if (name !== undefined && !this.chains.has(name)) {
                    this.chains.set(name, [])
                }
                continue
            }
            if (line.startsWith('-F ')) {
                const name = line.slice(3).trim()
                this.chains.set(name, [])
                continue
            }
            if (line.startsWith('-A ')) {
                const [, name, ...rest] = line.split(/\s+/)
                if (name === undefined) continue
                const rules = this.chains.get(name) ?? []
                rules.push(['-A', name, ...rest].join(' '))
                this.chains.set(name, rules)
            }
        }
        return base
    }
}

const fakeHost = (iptables: FakeIptables) => ({
    run: (command: string, argv: readonly string[]) =>
        Effect.succeed(iptables.run(command, argv)),
    runWithInput: (command: string, argv: readonly string[], input: string) =>
        Effect.succeed(iptables.restore(command, argv, input)),
})

type FakeWorld = {
    readonly docker: DockerEngineShape
    readonly setServices: (labels: Record<string, string>[]) => void
    readonly setTasks: (
        tasks: {
            label: Record<string, string>
            nodeId: string
            addresses: string[]
        }[]
    ) => void
    readonly setContainers: (containers: Record<string, string>[]) => void
    readonly addresses: string[]
}

const fakeWorld = (addresses: string[] = []): FakeWorld => {
    let services: { labels: Record<string, string>[] } = { labels: [] }
    let tasks: {
        label: Record<string, string>
        nodeId: string
        addresses: string[]
    }[] = []
    let containers: Record<string, string>[] = []
    const docker = {
        swarmNodeId: () => Effect.succeed('node-1'),
        listServices: () =>
            Effect.succeed(
                services.labels.map((labels, index) => ({
                    id: `service-${String(index)}`,
                    name: `service-${String(index)}`,
                    labels,
                    containerLabels: labels,
                }))
            ),
        listTasks: () =>
            Effect.succeed(
                tasks.map((task, index) => ({
                    id: `task-${String(index)}`,
                    serviceId: 'service-0',
                    nodeId: task.nodeId,
                    desiredState: 'running',
                    state: 'running',
                    labels: task.label,
                    networkAddresses: {
                        'deployer-project-1': task.addresses,
                    },
                }))
            ),
        listContainers: () =>
            Effect.succeed(
                containers.map((labels, index) => ({
                    id: `container-${String(index)}`,
                    names: [],
                    labels,
                    running: true,
                }))
            ),
        inspectContainer: (name: string) =>
            Effect.succeed({
                id: name,
                running: true,
                labels: {},
                networks: ['deployer-project-1'],
                networkAddresses: { 'deployer-project-1': addresses },
                publishedPorts: [],
                health: 'none' as const,
                healthcheckCommand: null,
                healthLog: null,
            }),
        listNetworks: () =>
            Effect.succeed([
                {
                    id: 'n1',
                    name: 'deployer-project-1',
                    driver: 'overlay',
                    internal: false,
                    labels: {},
                    subnets: [boundarySubnet],
                },
                {
                    id: 'n2',
                    name: 'deployer-platform-overlay',
                    driver: 'overlay',
                    internal: false,
                    labels: { 'deployer.platform': 'true' },
                    subnets: [platformSubnet],
                },
            ]),
    } as unknown as DockerEngineShape
    return {
        docker,
        setServices: (labels) => {
            services = { labels }
        },
        setTasks: (next) => {
            tasks = next
        },
        setContainers: (next) => {
            containers = next
        },
        addresses,
    }
}

const run = <A, E>(
    _executor: EgressExecutor['Service'],
    world: FakeWorld,
    iptables: FakeIptables,
    effect: Effect.Effect<A, E, HostCommands | DockerEngine>
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(DockerEngine, world.docker),
            Effect.provideService(
                HostCommands,
                fakeHost(iptables) as HostCommands['Service']
            )
        )
    )

describe('EgressExecutor', () => {
    it('refuses when iptables is not installed', async () => {
        const iptables = new FakeIptables()
        iptables.missingBinary = true
        const world = fakeWorld()
        const executor = new EgressExecutor.live({ now: () => 1 })
        await expect(
            run(
                executor,
                world,
                iptables,
                executor.apply({
                    chain: policyFor('none').chain,
                    policy: policyFor('none'),
                })
            )
        ).rejects.toMatchObject({ _tag: 'EgressUnavailable' })
    })

    it('refuses when the process lacks permission', async () => {
        const iptables = new FakeIptables()
        iptables.permissionDenied = true
        const executor = new EgressExecutor.live({ now: () => 1 })
        await expect(
            run(
                executor,
                fakeWorld(),
                iptables,
                executor.apply({
                    chain: policyFor('static').chain,
                    policy: policyFor('static'),
                })
            )
        ).rejects.toMatchObject({
            _tag: 'EgressUnavailable',
            reason: expect.stringContaining('NET_ADMIN'),
        })
    })

    it('applies a supplied policy idempotently and verifies it', async () => {
        const iptables = new FakeIptables()
        const world = fakeWorld()
        const executor = new EgressExecutor.live({ now: () => 123 })
        const policy = policyFor('static')
        const labels = workloadEgressLabels(policy)
        world.setServices([labels])
        world.setTasks([
            { label: labels, nodeId: 'node-1', addresses: ['10.20.0.5'] },
        ])
        const applied = await run(
            executor,
            world,
            iptables,
            executor.apply({ chain: policy.chain, policy })
        )
        expect(applied.state).toBe('enforced')
        expect(applied.scope).toBe('tasks')
        expect(applied.selectors).toEqual(['10.20.0.5/32'])
        expect(applied.checkedAt).toBe(123)
        const jumps = iptables.dockerUser.filter((rule) =>
            rule.includes(policy.chain)
        )
        expect(jumps).toHaveLength(1)

        const again = await run(
            executor,
            world,
            iptables,
            executor.apply({ chain: policy.chain, policy })
        )
        expect(again.state).toBe('enforced')
        expect(
            iptables.dockerUser.filter((rule) => rule.includes(policy.chain))
        ).toHaveLength(1)
    })

    it('never widens a supplied policy to the boundary subnet when no task is local', async () => {
        const iptables = new FakeIptables()
        const executor = new EgressExecutor.live({ now: () => 5 })
        const policy = policyFor('static')
        const applied = await run(
            executor,
            fakeWorld(),
            iptables,
            executor.apply({ chain: policy.chain, policy })
        )
        expect(applied.state).toBe('pending')
        expect(applied.scope).toBe('none')
        expect(applied.selectors).toEqual([])
        expect(iptables.dockerUser).toEqual([])
        expect(iptables.chains.has(policy.chain)).toBe(false)
    })

    it('rejects an unknown chain and an invalid policy', async () => {
        const iptables = new FakeIptables()
        const executor = new EgressExecutor.live()
        await expect(
            run(
                executor,
                fakeWorld(),
                iptables,
                executor.apply({ chain: 'DEPLOYER-EG-00000000' })
            )
        ).rejects.toMatchObject({ _tag: 'EgressInvalid' })

        const policy = policyFor('static')
        await expect(
            run(
                executor,
                fakeWorld(),
                iptables,
                executor.apply({
                    chain: policy.chain,
                    policy: { ...policy, boundarySubnet: '10.0.0.0/99' },
                })
            )
        ).rejects.toMatchObject({ _tag: 'EgressInvalid' })
    })

    it('reconciles task jumps from the Docker labels and removes orphan chains', async () => {
        const iptables = new FakeIptables()
        const world = fakeWorld()
        const policy = policyFor('static')
        const labels = workloadEgressLabels(policy)
        world.setServices([labels])
        world.setTasks([
            { label: labels, nodeId: 'node-1', addresses: ['10.20.0.5'] },
            { label: labels, nodeId: 'node-1', addresses: ['10.20.0.6'] },
            // A task on another node is not this host's traffic.
            { label: labels, nodeId: 'node-2', addresses: ['10.20.0.9'] },
        ])
        let clock = 1
        const executor = new EgressExecutor.live({ now: () => clock })
        const first = await run(
            executor,
            world,
            iptables,
            executor.apply({ chain: policy.chain })
        )
        expect(first.scope).toBe('tasks')
        expect(first.selectors.sort()).toEqual(['10.20.0.5/32', '10.20.0.6/32'])

        world.setTasks([
            { label: labels, nodeId: 'node-1', addresses: ['10.20.0.5'] },
        ])
        const second = await run(
            executor,
            world,
            iptables,
            executor.apply({ chain: policy.chain })
        )
        expect(second.selectors).toEqual(['10.20.0.5/32'])
        expect(
            iptables.dockerUser.filter((rule) => rule.includes(policy.chain))
        ).toEqual([`-A DOCKER-USER -s 10.20.0.5/32 -j ${policy.chain}`])

        // The policy disappears: once the runtime's confirmation window lapses, the next
        // pass removes the chain it left behind.
        world.setServices([])
        world.setTasks([])
        clock = 10 * 60_000
        await run(executor, world, iptables, executor.reconcile())
        expect(iptables.chains.has(policy.chain)).toBe(false)
        expect(iptables.dockerUser).toEqual([])
    })

    it('status reports enforced only after the read-back, and remove clears the chain', async () => {
        const iptables = new FakeIptables()
        const executor = new EgressExecutor.live({ now: () => 7 })
        const policy = policyFor('none')
        const labels = workloadEgressLabels(policy)
        const world = fakeWorld()
        world.setServices([labels])
        world.setTasks([
            { label: labels, nodeId: 'node-1', addresses: ['10.20.0.5'] },
        ])
        await run(
            executor,
            world,
            iptables,
            executor.apply({ chain: policy.chain, policy })
        )
        const status = await run(
            executor,
            world,
            iptables,
            executor.status({ chain: policy.chain, policy })
        )
        expect(status.statuses[0]?.state).toBe('enforced')

        // Remove one required rule: the re-read must no longer claim enforcement.
        iptables.chains.set(policy.chain, [
            `-A ${policy.chain} -j DROP`,
            `-A ${policy.chain} -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN`,
        ])
        const tampered = await run(
            executor,
            world,
            iptables,
            executor.status({ chain: policy.chain, policy })
        )
        expect(tampered.statuses[0]?.state).toBe('failed')
        expect(tampered.statuses[0]?.detail).toContain('missing rules')

        const removed = await run(
            executor,
            world,
            iptables,
            executor.remove(policy.chain)
        )
        expect(removed.removed).toBe(true)
        expect(iptables.chains.has(policy.chain)).toBe(false)
    })
})
