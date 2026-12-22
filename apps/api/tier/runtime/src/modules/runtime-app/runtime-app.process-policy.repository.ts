import { and, eq } from 'drizzle-orm'
import { Context } from 'effect'

import type {
    RuntimeProcessPolicy,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import { runtimeAppProcessHardeningPolicies } from '@deployer/schema/global/runtime/runtime-app-process-hardening'
import { runtimeAppProcessPolicies } from '@deployer/schema/global/runtime/runtime-app-processes'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import { RUNTIME_APP_PROCESS_DEFAULT_POLICY } from './runtime-app.g04.rules'
import { HARDENING_DEFAULTS } from './runtime-app.process-hardening'

export type RuntimeAppProcessPolicyRecord = RuntimeProcessPolicy

export type RuntimeAppProcessPolicyPatch = Partial<
    Omit<RuntimeAppProcessPolicyRecord, 'revision'>
>

export type RuntimeAppProcessPolicyUpdateResult =
    | { readonly ok: true; readonly policy: RuntimeAppProcessPolicyRecord }
    | {
          readonly ok: false
          readonly kind: 'revision_conflict'
          readonly current: RuntimeAppProcessPolicyRecord
      }

export type RuntimeAppProcessPolicyAuditEvent = {
    readonly claims: Pick<
        WorkloadAssertionClaims,
        | 'organizationId'
        | 'projectId'
        | 'environmentId'
        | 'environment'
        | 'serviceId'
        | 'deploymentId'
        | 'sub'
        | 'act'
        | 'node'
        | 'requestId'
        | 'traceparent'
    >
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppProcessPolicyRepositoryShape = {
    readonly getPolicy: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppProcessPolicyRecord>
    readonly updatePolicy: (
        claims: WorkloadAssertionClaims,
        patch: RuntimeAppProcessPolicyPatch,
        expectedRevision?: number
    ) => Promise<RuntimeAppProcessPolicyUpdateResult>
    readonly recordAudit: (
        event: RuntimeAppProcessPolicyAuditEvent
    ) => Promise<void>
}

export function defaultProcessPolicyRecord(): RuntimeAppProcessPolicyRecord {
    return {
        ...RUNTIME_APP_PROCESS_DEFAULT_POLICY,
        taskCommandAllowlist:
            RUNTIME_APP_PROCESS_DEFAULT_POLICY.taskCommandAllowlist === null
                ? null
                : [...RUNTIME_APP_PROCESS_DEFAULT_POLICY.taskCommandAllowlist],
        runAsUid: HARDENING_DEFAULTS.runAsUid,
        runAsGid: HARDENING_DEFAULTS.runAsGid,
        privileged: HARDENING_DEFAULTS.privileged,
        capabilitiesDrop: [...HARDENING_DEFAULTS.capabilitiesDrop],
        capabilitiesAdd: [...HARDENING_DEFAULTS.capabilitiesAdd],
        readonlyRootfs: HARDENING_DEFAULTS.readonlyRootfs,
        noNewPrivileges: HARDENING_DEFAULTS.noNewPrivileges,
        seccompProfile: 'RuntimeDefault',
        revision: 1,
    }
}

function stringArray(value: unknown, fallback: readonly string[]): string[] {
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : [...fallback]
}

function policyKey(claims: WorkloadAssertionClaims): string {
    return `${claims.organizationId}:${claims.serviceId}:${claims.deploymentId}:${claims.sub}`
}

function clonePolicy(
    policy: RuntimeAppProcessPolicyRecord
): RuntimeAppProcessPolicyRecord {
    return {
        ...policy,
        taskCommandAllowlist: policy.taskCommandAllowlist
            ? [...policy.taskCommandAllowlist]
            : null,
        capabilitiesDrop: [...policy.capabilitiesDrop],
        capabilitiesAdd: [...policy.capabilitiesAdd],
    }
}

export type MemoryProcessPolicyRepository =
    RuntimeAppProcessPolicyRepositoryShape & {
        readonly state: {
            readonly policies: Map<string, RuntimeAppProcessPolicyRecord>
            readonly audits: RuntimeAppProcessPolicyAuditEvent[]
        }
    }

export function makeMemoryProcessPolicyRepository(
    options: { readonly now?: () => Date } = {}
): MemoryProcessPolicyRepository {
    const now = options.now ?? (() => new Date())
    const state = {
        policies: new Map<string, RuntimeAppProcessPolicyRecord>(),
        audits: [] as RuntimeAppProcessPolicyAuditEvent[],
    }
    return {
        state,
        getPolicy(claims) {
            const key = policyKey(claims)
            const existing = state.policies.get(key)
            if (existing !== undefined)
                return Promise.resolve(clonePolicy(existing))
            const defaults = defaultProcessPolicyRecord()
            state.policies.set(key, defaults)
            return Promise.resolve(clonePolicy(defaults))
        },
        updatePolicy(claims, patch, expectedRevision) {
            const key = policyKey(claims)
            const current =
                state.policies.get(key) ?? defaultProcessPolicyRecord()
            if (
                expectedRevision !== undefined &&
                expectedRevision !== current.revision
            ) {
                // A conflicting update must not mutate either base or
                // hardening state (including inserting default rows).
                return Promise.resolve({
                    ok: false as const,
                    kind: 'revision_conflict' as const,
                    current: clonePolicy(current),
                })
            }
            const next: RuntimeAppProcessPolicyRecord = {
                ...current,
                ...patch,
                taskCommandAllowlist:
                    patch.taskCommandAllowlist !== undefined
                        ? patch.taskCommandAllowlist === null
                            ? null
                            : [...patch.taskCommandAllowlist]
                        : current.taskCommandAllowlist === null
                          ? null
                          : [...current.taskCommandAllowlist],
                capabilitiesDrop:
                    patch.capabilitiesDrop !== undefined
                        ? [...patch.capabilitiesDrop]
                        : [...current.capabilitiesDrop],
                capabilitiesAdd:
                    patch.capabilitiesAdd !== undefined
                        ? [...patch.capabilitiesAdd]
                        : [...current.capabilitiesAdd],
                revision: current.revision + 1,
            }
            state.policies.set(key, next)
            return Promise.resolve({
                ok: true as const,
                policy: clonePolicy(next),
            })
        },
        recordAudit(event) {
            state.audits.push({
                ...event,
                createdAt: event.createdAt ?? now(),
            })
            return Promise.resolve()
        },
    }
}

/** Live Drizzle repository merging runtime_app_process_policies + hardening rows. */
export class RuntimeAppProcessPolicyRepository extends Context.Service<
    RuntimeAppProcessPolicyRepository,
    RuntimeAppProcessPolicyRepositoryShape
>()('runtime/RuntimeAppProcessPolicyRepository') {
    static readonly live = class RuntimeAppProcessPolicyRepositoryImpl implements RuntimeAppProcessPolicyRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        private baseScope(claims: WorkloadAssertionClaims) {
            return and(
                eq(
                    runtimeAppProcessPolicies.organizationId,
                    claims.organizationId
                ),
                eq(runtimeAppProcessPolicies.serviceId, claims.serviceId),
                eq(runtimeAppProcessPolicies.deploymentId, claims.deploymentId),
                eq(runtimeAppProcessPolicies.workloadId, claims.sub)
            )
        }

        private hardeningScope(claims: WorkloadAssertionClaims) {
            return and(
                eq(
                    runtimeAppProcessHardeningPolicies.organizationId,
                    claims.organizationId
                ),
                eq(
                    runtimeAppProcessHardeningPolicies.serviceId,
                    claims.serviceId
                ),
                eq(
                    runtimeAppProcessHardeningPolicies.deploymentId,
                    claims.deploymentId
                ),
                eq(runtimeAppProcessHardeningPolicies.workloadId, claims.sub)
            )
        }

        async getPolicy(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppProcessPolicyRecord> {
            const baseScope = this.baseScope(claims)
            let baseRows = await this.db
                .select()
                .from(runtimeAppProcessPolicies)
                .where(baseScope)
                .limit(1)
            if (baseRows[0] === undefined) {
                const defaults = defaultProcessPolicyRecord()
                await this.db
                    .insert(runtimeAppProcessPolicies)
                    .values({
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        maxChildren: defaults.maxChildren,
                        createRateLimitPerMinute:
                            defaults.createRateLimitPerMinute,
                        killSwitch: defaults.killSwitch,
                        execEnabled: defaults.execEnabled,
                        execRequiresApproval: defaults.execRequiresApproval,
                        taskCommandAllowlist: defaults.taskCommandAllowlist,
                        maxCpuNano: defaults.maxCpuNano,
                        maxMemoryBytes: defaults.maxMemoryBytes,
                    })
                    .onConflictDoNothing()
                baseRows = await this.db
                    .select()
                    .from(runtimeAppProcessPolicies)
                    .where(baseScope)
                    .limit(1)
            }
            const hardeningScope = this.hardeningScope(claims)
            let hardeningRows = await this.db
                .select()
                .from(runtimeAppProcessHardeningPolicies)
                .where(hardeningScope)
                .limit(1)
            if (hardeningRows[0] === undefined) {
                await this.db
                    .insert(runtimeAppProcessHardeningPolicies)
                    .values({
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        runAsUid: HARDENING_DEFAULTS.runAsUid,
                        runAsGid: HARDENING_DEFAULTS.runAsGid,
                        privileged: HARDENING_DEFAULTS.privileged,
                        capabilitiesDrop: [
                            ...HARDENING_DEFAULTS.capabilitiesDrop,
                        ],
                        capabilitiesAdd: [
                            ...HARDENING_DEFAULTS.capabilitiesAdd,
                        ],
                        readonlyRootfs: HARDENING_DEFAULTS.readonlyRootfs,
                        noNewPrivileges: HARDENING_DEFAULTS.noNewPrivileges,
                        seccompProfile: HARDENING_DEFAULTS.seccompProfile,
                        revision: 1,
                    })
                    .onConflictDoNothing()
                hardeningRows = await this.db
                    .select()
                    .from(runtimeAppProcessHardeningPolicies)
                    .where(hardeningScope)
                    .limit(1)
            }
            const base = baseRows[0]
            const hardening = hardeningRows[0]
            const defaults = defaultProcessPolicyRecord()
            return {
                maxChildren: base?.maxChildren ?? defaults.maxChildren,
                createRateLimitPerMinute:
                    base?.createRateLimitPerMinute ??
                    defaults.createRateLimitPerMinute,
                killSwitch: base?.killSwitch ?? defaults.killSwitch,
                execEnabled: base?.execEnabled ?? defaults.execEnabled,
                execRequiresApproval:
                    base?.execRequiresApproval ?? defaults.execRequiresApproval,
                taskCommandAllowlist: Array.isArray(base?.taskCommandAllowlist)
                    ? stringArray(base.taskCommandAllowlist, [])
                    : null,
                maxCpuNano: base?.maxCpuNano ?? defaults.maxCpuNano,
                maxMemoryBytes: base?.maxMemoryBytes ?? defaults.maxMemoryBytes,
                runAsUid: hardening?.runAsUid ?? defaults.runAsUid,
                runAsGid: hardening?.runAsGid ?? defaults.runAsGid,
                privileged: hardening?.privileged ?? defaults.privileged,
                capabilitiesDrop: stringArray(
                    hardening?.capabilitiesDrop,
                    defaults.capabilitiesDrop
                ),
                capabilitiesAdd: stringArray(
                    hardening?.capabilitiesAdd,
                    defaults.capabilitiesAdd
                ),
                readonlyRootfs:
                    hardening?.readonlyRootfs ?? defaults.readonlyRootfs,
                noNewPrivileges:
                    hardening?.noNewPrivileges ?? defaults.noNewPrivileges,
                seccompProfile: 'RuntimeDefault',
                revision: Math.max(1, hardening?.revision ?? 1),
            }
        }

        async updatePolicy(
            claims: WorkloadAssertionClaims,
            patch: RuntimeAppProcessPolicyPatch,
            expectedRevision?: number
        ): Promise<RuntimeAppProcessPolicyUpdateResult> {
            const current = await this.getPolicy(claims)
            if (
                expectedRevision !== undefined &&
                expectedRevision !== current.revision
            ) {
                return {
                    ok: false,
                    kind: 'revision_conflict',
                    current,
                }
            }
            const next: RuntimeAppProcessPolicyRecord = {
                ...current,
                ...patch,
                revision: current.revision + 1,
            }
            const now = new Date()
            const hardeningScope = this.hardeningScope(claims)
            const hardeningValues = {
                runAsUid: next.runAsUid,
                runAsGid: next.runAsGid,
                privileged: next.privileged,
                capabilitiesDrop: [...next.capabilitiesDrop],
                capabilitiesAdd: [...next.capabilitiesAdd],
                readonlyRootfs: next.readonlyRootfs,
                noNewPrivileges: next.noNewPrivileges,
                seccompProfile: next.seccompProfile,
            }
            const baseValues = {
                maxChildren: next.maxChildren,
                createRateLimitPerMinute: next.createRateLimitPerMinute,
                killSwitch: next.killSwitch,
                execEnabled: next.execEnabled,
                execRequiresApproval: next.execRequiresApproval,
                taskCommandAllowlist: next.taskCommandAllowlist,
                maxCpuNano: next.maxCpuNano,
                maxMemoryBytes: next.maxMemoryBytes,
            }
            const updated = await this.db.transaction(async (tx) => {
                // CAS the hardening revision first. Only once it succeeds do we
                // touch the base policy row, so a revision conflict leaves both
                // tables unchanged instead of committing a partial base update.
                let hardeningRows = await tx
                    .update(runtimeAppProcessHardeningPolicies)
                    .set({
                        ...hardeningValues,
                        revision: next.revision,
                        updatedAt: now,
                    })
                    .where(
                        and(
                            hardeningScope,
                            eq(
                                runtimeAppProcessHardeningPolicies.revision,
                                current.revision
                            )
                        )
                    )
                    .returning()
                if (hardeningRows[0] === undefined) {
                    const existing = await tx
                        .select({
                            id: runtimeAppProcessHardeningPolicies.id,
                        })
                        .from(runtimeAppProcessHardeningPolicies)
                        .where(hardeningScope)
                        .limit(1)
                    if (existing[0] !== undefined) return null
                    hardeningRows = await tx
                        .insert(runtimeAppProcessHardeningPolicies)
                        .values({
                            organizationId: claims.organizationId,
                            projectId: claims.projectId,
                            environmentId: claims.environmentId,
                            serviceId: claims.serviceId,
                            deploymentId: claims.deploymentId,
                            workloadId: claims.sub,
                            ...hardeningValues,
                            revision: next.revision,
                            updatedAt: now,
                        })
                        .onConflictDoNothing()
                        .returning()
                    if (hardeningRows[0] === undefined) return null
                }
                await tx
                    .insert(runtimeAppProcessPolicies)
                    .values({
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        environmentId: claims.environmentId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        workloadId: claims.sub,
                        ...baseValues,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: [
                            runtimeAppProcessPolicies.organizationId,
                            runtimeAppProcessPolicies.serviceId,
                            runtimeAppProcessPolicies.deploymentId,
                            runtimeAppProcessPolicies.workloadId,
                        ],
                        set: {
                            ...baseValues,
                            updatedAt: now,
                        },
                    })
                return hardeningRows[0]
            })
            if (updated === null) {
                const latest = await this.getPolicy(claims)
                return { ok: false, kind: 'revision_conflict', current: latest }
            }
            return { ok: true, policy: clonePolicy(next) }
        }

        async recordAudit(
            event: RuntimeAppProcessPolicyAuditEvent
        ): Promise<void> {
            const claims = event.claims
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }
    }
}
