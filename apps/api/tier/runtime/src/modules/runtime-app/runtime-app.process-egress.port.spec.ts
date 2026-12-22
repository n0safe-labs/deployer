import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    planProcessDefaultDenyEgress,
    RuntimeAppEgressDefaultDenyPort,
} from './runtime-app.process-egress.port'
import { testClaims } from './runtime-app.g04.test-helpers'

import type { WorkloadEgressEnforcement } from '@deployer/node-agent-contracts/node/egress'
import type { ClientContext, ClientLink } from '@orpc/client'

const claims = testClaims()
const plan = planProcessDefaultDenyEgress(claims)

function enforcement(
    overrides: Partial<WorkloadEgressEnforcement> = {}
): WorkloadEgressEnforcement {
    return {
        chain: plan.chain,
        mode: 'none',
        state: 'enforced',
        scope: 'none',
        serviceName: plan.serviceName,
        nodeId: 'node_a',
        detail: 'default-deny chain enforced',
        selectors: [],
        boundarySubnet: null,
        platformSubnet: null,
        checkedAt: 1_800_000_000_000,
        ...overrides,
    }
}

function fakeLink(options: {
    readonly apply?: WorkloadEgressEnforcement
    readonly status?: WorkloadEgressEnforcement[]
    readonly onCall?: (path: readonly string[]) => void
}): ClientLink<ClientContext> {
    return {
        call: async (
            path: readonly string[],
            _input: unknown,
            _callOptions: unknown
        ) => {
            options.onCall?.(path)
            if (path.join('.') === 'node.egress.apply') {
                return options.apply ?? enforcement()
            }
            if (path.join('.') === 'node.egress.status') {
                return {
                    statuses: options.status ?? [enforcement()],
                }
            }
            throw new Error(`unexpected node path ${path.join('.')}`)
        },
    } as unknown as ClientLink<ClientContext>
}

const portOf = (
    link: ClientLink<ClientContext>,
    overrides: { readonly timeoutMs?: number } = {}
) =>
    new RuntimeAppEgressDefaultDenyPort.live({
        socketPath: () => '/tmp/fake-node-agent.sock',
        link: () => link,
        ...overrides,
    })

describe('default-deny egress capability port', () => {
    it('derives a mode none chain from claims and verifies apply then status readback', async () => {
        expect(plan.policy.mode).toBe('none')
        expect(plan.policy.chain).toBe(plan.chain)
        expect(plan.policy.serviceName).toBe(plan.serviceName)
        const paths: string[] = []
        const link = fakeLink({
            onCall: (path) => paths.push(path.join('.')),
        })
        const result = await Effect.runPromise(portOf(link).enforce(claims))
        expect(paths).toEqual(['node.egress.apply', 'node.egress.status'])
        expect(result).toMatchObject({
            enforced: true,
            chain: plan.chain,
            mode: 'none',
            serviceName: plan.serviceName,
            nodeId: 'node_a',
        })

        const injectedOnly = await Effect.runPromise(
            new RuntimeAppEgressDefaultDenyPort.live({
                link: () => fakeLink({}),
            }).enforce(claims)
        )
        expect(injectedOnly.enforced).toBe(true)
    })

    it('refuses pending, failed and mismatched readback instead of fabricating enforced', async () => {
        for (const state of ['pending', 'failed', 'unavailable'] as const) {
            const result = await Effect.runPromise(
                portOf(
                    fakeLink({
                        apply: enforcement({
                            state,
                            detail: `state is ${state}`,
                        }),
                        status: [
                            enforcement({
                                state,
                                detail: `state is ${state}`,
                            }),
                        ],
                    })
                ).enforce(claims)
            )
            expect(result.enforced, state).toBe(false)
            if (!result.enforced) {
                expect(result.reason).toContain(state)
            }
        }

        const mismatched = await Effect.runPromise(
            portOf(
                fakeLink({
                    status: [
                        enforcement({
                            chain: 'DEPLOYER-EG-ffffffff',
                        }),
                    ],
                })
            ).enforce(claims)
        )
        expect(mismatched.enforced).toBe(false)
        if (!mismatched.enforced) {
            expect(mismatched.reason).toContain('did not report chain')
        }
    })

    it('refuses missing socket/env, missing socket file, timeout and refused calls', async () => {
        const missingEnv = await Effect.runPromise(
            new RuntimeAppEgressDefaultDenyPort.live({ env: {} }).enforce(
                claims
            )
        )
        expect(missingEnv.enforced).toBe(false)
        if (!missingEnv.enforced) {
            expect(missingEnv.reason).toContain('NODE_AGENT_SOCKET')
        }

        const missingFile = await Effect.runPromise(
            new RuntimeAppEgressDefaultDenyPort.live({
                env: { NODE_AGENT_SOCKET: '/no/such/agent.sock' },
            }).enforce(claims)
        )
        expect(missingFile.enforced).toBe(false)
        if (!missingFile.enforced) {
            expect(missingFile.reason).toContain('NODE_AGENT_SOCKET')
        }

        const refused = await Effect.runPromise(
            portOf(
                fakeLink({
                    onCall: (path) => {
                        if (path.join('.') === 'node.egress.apply') {
                            throw new Error('egress apply refused')
                        }
                    },
                })
            ).enforce(claims)
        )
        expect(refused.enforced).toBe(false)
        if (!refused.enforced) {
            expect(refused.reason).toContain('egress apply refused')
        }

        const never = {
            call: () => new Promise(() => undefined),
        } as unknown as ClientLink<ClientContext>
        const timedOut = await Effect.runPromise(
            portOf(never, { timeoutMs: 20 }).enforce(claims)
        )
        expect(timedOut.enforced).toBe(false)
        if (!timedOut.enforced) {
            expect(timedOut.reason).toContain('timed out')
        }
    })
})
