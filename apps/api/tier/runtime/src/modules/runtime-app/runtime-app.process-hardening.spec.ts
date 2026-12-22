import { describe, expect, it } from 'vitest'

import { RuntimeAppG03PreconditionError } from './runtime-app.g03.errors'
import { buildHardenedProcessSpec } from './runtime-app.g04.rules'
import { testClaims } from './runtime-app.g04.test-helpers'
import {
    HARDENING_DEFAULTS,
    applyProcessHardeningToSpec,
    checkProcessPolicyUpdate,
    evaluateProcessHardening,
    normalizeHardeningPolicy,
    verifyProcessInspectHardening,
    type ProcessHardeningPolicy,
} from './runtime-app.process-hardening'

const CONFIG = {
    cosignEnforceAvailable: true,
    egressDefaultDenyAvailable: true,
    imagePolicyAvailable: true,
}

const IMAGE = `ghcr.io/deployer/app@sha256:${'a'.repeat(64)}`
const claims = testClaims()

function safePolicy(
    overrides: Partial<ProcessHardeningPolicy> = {}
): ProcessHardeningPolicy {
    return { ...HARDENING_DEFAULTS, ...overrides }
}

function refusal(
    policy: Partial<ProcessHardeningPolicy> | null,
    extra: { spec?: unknown; expectedNetwork?: string } = {}
): RuntimeAppG03PreconditionError | null {
    return evaluateProcessHardening({
        config: CONFIG,
        policy,
        ...extra,
    })
}

describe('process hardening gate matrix', () => {
    it('accepts the safe default policy and config', () => {
        expect(refusal(null)).toBeNull()
        expect(refusal(safePolicy())).toBeNull()
    })

    it('refuses root uid/gid, privileged, added capabilities, missing ALL drop, writable rootfs, no-new-privileges off and non-default seccomp', () => {
        const cases: [Partial<ProcessHardeningPolicy>, string, string][] =
            [
                [{ runAsUid: 0 }, 'run_as_root_forbidden', 'runAsUid'],
                [{ runAsGid: 0 }, 'run_as_root_forbidden', 'runAsGid'],
                [{ privileged: true }, 'privileged_forbidden', 'privileged'],
                [
                    { capabilitiesAdd: ['NET_RAW'] },
                    'capabilities_add_forbidden',
                    'capabilitiesAdd',
                ],
                [
                    { capabilitiesDrop: ['NET_RAW'] },
                    'capabilities_drop_required',
                    'capabilitiesDrop',
                ],
                [
                    { readonlyRootfs: false },
                    'readonly_rootfs_required',
                    'readonlyRootfs',
                ],
                [
                    { noNewPrivileges: false },
                    'no_new_privileges_required',
                    'noNewPrivileges',
                ],
                [
                    { seccompProfile: 'unconfined' },
                    'seccomp_profile_unsupported',
                    'seccompProfile',
                ],
                [
                    { seccompProfile: 'RuntimeDefault2' },
                    'seccomp_profile_unsupported',
                    'seccompProfile',
                ],
            ]
        for (const [overrides, reason, field] of cases) {
            const error = refusal(safePolicy(overrides))
            expect(error, reason).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect(error?.reason).toBe(reason)
            expect(error?.details).toMatchObject({
                field,
                dependency: 'process-policy',
            })
            expect(String(error?.details.manualPath)).toContain(
                'Operator → Runtime → workload process policy'
            )
        }
    })

    it('keeps existing cosign, egress and image policy dependency gates', () => {
        for (const [config, reason, dependency] of [
            [
                { ...CONFIG, cosignEnforceAvailable: false },
                'cosign_enforce_unavailable',
                'cosign-enforce',
            ],
            [
                { ...CONFIG, egressDefaultDenyAvailable: false },
                'egress_default_deny_unavailable',
                'egress-default-deny',
            ],
            [
                { ...CONFIG, imagePolicyAvailable: false },
                'image_policy_unavailable',
                'image-policy',
            ],
        ] as const) {
            const error = evaluateProcessHardening({ config })
            expect(error?.reason).toBe(reason)
            expect(error?.details).toMatchObject({ dependency })
        }
    })

    it('rejects spec invariants that weaken hardening', () => {
        const built = buildHardenedProcessSpec({
            claims,
            name: 'worker',
            image: IMAGE,
            command: ['node', 'worker.js'],
        })
        const safe = applyProcessHardeningToSpec(built, safePolicy())
        expect(
            refusal(safePolicy(), {
                spec: safe,
                expectedNetwork: safe.HostConfig.NetworkMode,
            })
        ).toBeNull()
        expect(safe.seccompProfile).toBe('RuntimeDefault')
        expect(safe.User).toBe('1000:1000')
        expect(safe.HostConfig.CapDrop).toContain('ALL')
        expect(safe.HostConfig.CapAdd).toEqual([])
        expect(safe.HostConfig.SecurityOpt).toEqual(['no-new-privileges=true'])
        expect(safe.HostConfig.ReadonlyRootfs).toBe(true)
        expect(safe.HostConfig.Privileged).toBe(false)

        const { seccompProfile: _omitSeccomp, ...safeWithoutSeccomp } = safe
        const variants: [unknown, string][] = [
            [safeWithoutSeccomp, 'seccomp_profile_unsupported'],
            [
                { ...safe, seccompProfile: 'unconfined' },
                'seccomp_profile_unsupported',
            ],
            [
                { ...safe, seccompProfile: 'custom-profile' },
                'seccomp_profile_unsupported',
            ],
            [
                {
                    ...safe,
                    HostConfig: { ...safe.HostConfig, Privileged: true },
                },
                'privileged_forbidden',
            ],
            [
                {
                    ...safe,
                    HostConfig: { ...safe.HostConfig, ReadonlyRootfs: false },
                },
                'readonly_rootfs_required',
            ],
            [
                {
                    ...safe,
                    HostConfig: { ...safe.HostConfig, CapDrop: ['NET_RAW'] },
                },
                'capabilities_drop_required',
            ],
            [
                {
                    ...safe,
                    HostConfig: { ...safe.HostConfig, CapAdd: ['NET_RAW'] },
                },
                'capabilities_add_forbidden',
            ],
            [
                {
                    ...safe,
                    HostConfig: {
                        ...safe.HostConfig,
                        SecurityOpt: ['seccomp=unconfined'],
                    },
                },
                'no_new_privileges_required',
            ],
            [{ ...safe, User: '0:0' }, 'run_as_root_forbidden'],
            [{ ...safe, User: 'root' }, 'run_as_root_forbidden'],
            [
                {
                    ...safe,
                    HostConfig: { ...safe.HostConfig, NetworkMode: 'host' },
                },
                'network_mode_invalid',
            ],
            [
                {
                    ...safe,
                    HostConfig: {
                        ...safe.HostConfig,
                        Binds: ['/var/run/docker.sock:/var/run/docker.sock'],
                    },
                },
                'mounts_forbidden',
            ],
            [
                {
                    ...safe,
                    HostConfig: {
                        ...safe.HostConfig,
                        PortBindings: { '8080/tcp': [] },
                    },
                },
                'ports_forbidden',
            ],
        ]
        for (const [spec, reason] of variants) {
            const error = refusal(safePolicy(), {
                spec,
                expectedNetwork: safe.HostConfig.NetworkMode,
            })
            expect(error?.reason, reason).toBe(reason)
        }
        for (const spec of [
            safeWithoutSeccomp,
            { ...safe, seccompProfile: 'unconfined' },
            { ...safe, seccompProfile: 'custom-profile' },
        ]) {
            const error = refusal(safePolicy(), {
                spec,
                expectedNetwork: safe.HostConfig.NetworkMode,
            })
            expect(error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect(error?.reason).toBe('seccomp_profile_unsupported')
            expect(error?.details).toMatchObject({
                field: 'seccompProfile',
                dependency: 'process-policy',
            })
        }
        const wrongNetwork = refusal(safePolicy(), {
            spec: safe,
            expectedNetwork: 'deployer-svc-other',
        })
        expect(wrongNetwork?.reason).toBe('network_mode_invalid')
    })

    it('applies policy hardening to the spec, overriding weak values and marking seccomp', () => {
        const built = buildHardenedProcessSpec({
            claims,
            name: 'worker',
            image: IMAGE,
            command: ['node', 'worker.js'],
        })
        const applied = applyProcessHardeningToSpec(built, {
            runAsUid: 2000,
            runAsGid: 3000,
        })
        expect(applied.User).toBe('2000:3000')
        expect(applied.seccompProfile).toBe('RuntimeDefault')
        expect(applied.HostConfig.SecurityOpt).toContain(
            'no-new-privileges=true'
        )
        expect(applied.HostConfig.CapDrop).toContain('ALL')
        expect(applied.HostConfig.CapAdd).toEqual([])
        expect(applied.HostConfig.ReadonlyRootfs).toBe(true)
        expect(applied.HostConfig.Privileged).toBe(false)

        // Applying a weak policy still yields a hardened spec.
        const clamped = applyProcessHardeningToSpec(built, {
            runAsUid: 0,
            runAsGid: 0,
            privileged: true,
            capabilitiesAdd: ['NET_RAW'],
            capabilitiesDrop: ['NET_RAW'],
            readonlyRootfs: false,
            noNewPrivileges: false,
            seccompProfile: 'unconfined',
        })
        expect(clamped.User).toBe('1000:1000')
        expect(clamped.HostConfig.CapDrop).toContain('ALL')
        expect(clamped.HostConfig.CapAdd).toEqual([])
        expect(clamped.HostConfig.SecurityOpt).toEqual([
            'no-new-privileges=true',
        ])
        expect(clamped.HostConfig.ReadonlyRootfs).toBe(true)
        expect(clamped.seccompProfile).toBe('RuntimeDefault')
        expect(normalizeHardeningPolicy(undefined)).toEqual(HARDENING_DEFAULTS)
    })
})

describe('engine inspect hardening verification', () => {
    const baseInspect = {
        user: '1000:1000',
        privileged: false,
        readonlyRootfs: true,
        capDrop: ['ALL'],
        capAdd: [],
        securityOpt: ['no-new-privileges=true'],
        seccompProfile: 'RuntimeDefault' as const,
        networkMode: 'deployer-svc-svc',
    }

    it('accepts a fully hardened inspect record', () => {
        expect(
            verifyProcessInspectHardening({
                inspect: baseInspect,
                expectedNetwork: 'deployer-svc-svc',
            })
        ).toEqual({ ok: true })
    })

    it('reports missing inspect fields as unavailable', () => {
        for (const field of [
            'user',
            'privileged',
            'readonlyRootfs',
            'capDrop',
            'capAdd',
            'securityOpt',
            'networkMode',
        ] as const) {
            const inspect: Record<string, unknown> = Object.fromEntries(
                Object.entries(baseInspect).filter(([key]) => key !== field)
            )
            const result = verifyProcessInspectHardening({
                inspect,
                expectedNetwork: 'deployer-svc-svc',
            })
            expect(result).toMatchObject({
                ok: false,
                kind: 'unavailable',
                field,
            })
        }
    })

    it('rejects inspect missing or with a non-RuntimeDefault seccomp profile', () => {
        const { seccompProfile: _omit, ...withoutSeccomp } = baseInspect
        const cases: Parameters<typeof verifyProcessInspectHardening>[0]['inspect'][] = [
            withoutSeccomp,
            { ...baseInspect, seccompProfile: 'unconfined' },
            { ...baseInspect, seccompProfile: 'unknown' },
        ]
        for (const inspect of cases) {
            const result = verifyProcessInspectHardening({
                inspect,
                expectedNetwork: 'deployer-svc-svc',
            })
            expect(result).toMatchObject({
                ok: false,
                kind: 'mismatch',
                field: 'seccompProfile',
            })
        }
    })

    it('reports mismatch when the engine did not honor hardening', () => {
        const mismatches: [Record<string, unknown>, string][] = [
            [{ privileged: true }, 'privileged'],
            [{ readonlyRootfs: false }, 'readonlyRootfs'],
            [{ capDrop: ['NET_RAW'] }, 'capDrop'],
            [{ capAdd: ['NET_RAW'] }, 'capAdd'],
            [{ securityOpt: ['seccomp=unconfined'] }, 'securityOpt'],
            [{ seccompProfile: 'unconfined' }, 'seccompProfile'],
            [{ seccompProfile: 'unknown' }, 'seccompProfile'],
            [
                {
                    securityOpt: [
                        'no-new-privileges=true',
                        'seccomp=unconfined',
                    ],
                },
                'securityOpt',
            ],
            [{ user: '0:0' }, 'user'],
            [{ user: '2000:2000' }, 'user'],
            [{ user: 'root' }, 'user'],
            [{ networkMode: 'bridge' }, 'networkMode'],
        ]
        for (const [override, field] of mismatches) {
            const result = verifyProcessInspectHardening({
                inspect: { ...baseInspect, ...override },
                expectedNetwork: 'deployer-svc-svc',
            })
            expect(result).toMatchObject({
                ok: false,
                kind: 'mismatch',
                field,
            })
        }
    })
})

describe('process policy update weakening checks', () => {
    it('allows safe quota and hardening updates', () => {
        expect(checkProcessPolicyUpdate({ maxChildren: 4 })).toBeNull()
        expect(
            checkProcessPolicyUpdate({
                runAsUid: 2000,
                runAsGid: 2000,
                capabilitiesDrop: ['ALL', 'NET_RAW'],
            })
        ).toBeNull()
        expect(
            checkProcessPolicyUpdate({
                privileged: false,
                capabilitiesAdd: [],
                readonlyRootfs: true,
                noNewPrivileges: true,
                seccompProfile: 'RuntimeDefault',
            })
        ).toBeNull()
    })

    it('refuses each weakening field with typed details', () => {
        const cases: [Record<string, unknown>, string, string][] = [
            [
                { runAsUid: 0 },
                'hardening_policy_weakening_forbidden',
                'runAsUid',
            ],
            [
                { runAsGid: -1 },
                'hardening_policy_weakening_forbidden',
                'runAsGid',
            ],
            [
                { privileged: true },
                'hardening_policy_weakening_forbidden',
                'privileged',
            ],
            [
                { capabilitiesAdd: ['SYS_ADMIN'] },
                'hardening_policy_weakening_forbidden',
                'capabilitiesAdd',
            ],
            [
                { readonlyRootfs: false },
                'hardening_policy_weakening_forbidden',
                'readonlyRootfs',
            ],
            [
                { noNewPrivileges: false },
                'hardening_policy_weakening_forbidden',
                'noNewPrivileges',
            ],
            [
                { seccompProfile: 'unconfined' },
                'hardening_policy_weakening_forbidden',
                'seccompProfile',
            ],
            [
                { capabilitiesDrop: ['NET_RAW'] },
                'capabilities_drop_required',
                'capabilitiesDrop',
            ],
        ]
        for (const [input, reason, field] of cases) {
            const check = checkProcessPolicyUpdate(input)
            expect(check?.reason, field).toBe(reason)
            expect(check?.details).toMatchObject({
                field,
                dependency: 'process-policy',
            })
            expect(String(check?.details.manualPath)).toContain(
                'hardening must stay non-root/non-privileged/read-only/no-new-privileges/seccomp RuntimeDefault/cap drop ALL'
            )
        }
    })
})
