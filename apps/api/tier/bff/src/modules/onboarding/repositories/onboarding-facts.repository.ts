import { and, asc, desc, eq, inArray, or } from 'drizzle-orm'
import { Effect } from 'effect'

import type { ChecklistItemId } from '@deployer/bff-contracts/modules/onboarding'
import { organizationInvitation } from '@deployer/schema/global/identity/organization'
import { alertRules } from '@deployer/schema/global/platform/notifications'
import { platformBackupSchedules } from '@deployer/schema/global/platform/platform-backup'
import {
    projectDomains,
    serviceDomainMappings,
} from '@deployer/schema/global/project/domain'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { projects, services } from '@deployer/schema/global/project/deployment'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    OnboardingFacts,
    OnboardingFactsReader,
} from '../onboarding.ports'

/**
 * The checklist's persisted facts, read organization-scoped from the global
 * database — the same read-only projection the status-page project port
 * takes. Writes stay with their owners; this reader only names the rows
 * that prove an item. A source that cannot be read marks its item
 * `unverified` instead of failing the whole state read.
 */
class OnboardingFactsRepositoryImpl implements OnboardingFactsReader {
    facts(organizationId: string): ReturnType<OnboardingFactsReader['facts']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const unverified: ChecklistItemId[] = []
            const attempt = <A>(
                ids: readonly ChecklistItemId[],
                read: Effect.Effect<A, unknown, never>
            ): Effect.Effect<A | null> =>
                read.pipe(
                    Effect.catchCause(() => {
                        unverified.push(...ids)
                        return Effect.succeed(null)
                    })
                )

            const projectRows = yield* attempt(
                ['project_exists'],
                storage(database, (db) =>
                    db
                        .select({ id: projects.id, name: projects.name })
                        .from(projects)
                        .where(eq(projects.organizationId, organizationId))
                        .orderBy(asc(projects.createdAt))
                        .limit(1)
                )
            )
            const project = projectRows?.[0] ?? null

            const projectIds = yield* attempt(
                ['project_exists'],
                storage(database, (db) =>
                    db
                        .select({ id: projects.id })
                        .from(projects)
                        .where(eq(projects.organizationId, organizationId))
                        .limit(100)
                )
            ).pipe(Effect.map((rows) => rows?.map((row) => row.id) ?? []))

            const serviceIds = yield* attempt(
                ['alert_rule_exists'],
                storage(database, (db) =>
                    db
                        .select({ id: services.id })
                        .from(services)
                        .where(eq(services.organizationId, organizationId))
                        .limit(500)
                )
            ).pipe(Effect.map((rows) => rows?.map((row) => row.id) ?? []))

            const deployedRows = yield* attempt(
                ['service_deployed'],
                storage(database, (db) =>
                    db
                        .select({
                            serviceId: deployments.serviceId,
                            deploymentId: deployments.id,
                            serviceName: services.name,
                        })
                        .from(deployments)
                        .innerJoin(
                            services,
                            eq(services.id, deployments.serviceId)
                        )
                        .where(
                            and(
                                eq(deployments.organizationId, organizationId),
                                eq(deployments.status, 'success')
                            )
                        )
                        .orderBy(desc(deployments.createdAt))
                        .limit(1)
                )
            )

            const releaseRows = yield* attempt(
                ['first_release_succeeded'],
                storage(database, (db) =>
                    db
                        .select({
                            id: deployments.id,
                            serviceId: deployments.serviceId,
                        })
                        .from(deployments)
                        .where(
                            and(
                                eq(deployments.organizationId, organizationId),
                                eq(deployments.status, 'success')
                            )
                        )
                        .orderBy(asc(deployments.createdAt))
                        .limit(1)
                )
            )

            const verifiedRows = yield* attempt(
                ['domain_or_ingress_reachable'],
                storage(database, (db) =>
                    db
                        .select({
                            id: projectDomains.id,
                            domain: projectDomains.domain,
                        })
                        .from(projectDomains)
                        .innerJoin(
                            projects,
                            eq(projects.id, projectDomains.projectId)
                        )
                        .innerJoin(
                            serviceDomainMappings,
                            eq(
                                serviceDomainMappings.projectDomainId,
                                projectDomains.id
                            )
                        )
                        .where(
                            and(
                                eq(projects.organizationId, organizationId),
                                eq(
                                    projectDomains.verificationStatus,
                                    'verified'
                                )
                            )
                        )
                        .limit(1)
                )
            )

            const anyDomainRows = yield* attempt(
                ['domain_or_ingress_reachable'],
                storage(database, (db) =>
                    db
                        .select({ id: projectDomains.id })
                        .from(projectDomains)
                        .innerJoin(
                            projects,
                            eq(projects.id, projectDomains.projectId)
                        )
                        .where(eq(projects.organizationId, organizationId))
                        .limit(1)
                )
            )

            const alertRows = yield* attempt(
                ['alert_rule_exists'],
                storage(database, (db) => {
                    const scopeClauses = [
                        eq(alertRules.scope, 'platform'),
                        ...(projectIds.length > 0
                            ? [inArray(alertRules.projectId, projectIds)]
                            : []),
                        ...(serviceIds.length > 0
                            ? [inArray(alertRules.serviceId, serviceIds)]
                            : []),
                    ]
                    return db
                        .select({ id: alertRules.id, name: alertRules.name })
                        .from(alertRules)
                        .where(
                            and(
                                eq(alertRules.enabled, true),
                                or(...scopeClauses)
                            )
                        )
                        .orderBy(asc(alertRules.createdAt))
                        .limit(1)
                })
            )

            const backupRows = yield* attempt(
                ['backup_schedule_on'],
                storage(database, (db) =>
                    db
                        .select({ enabled: platformBackupSchedules.enabled })
                        .from(platformBackupSchedules)
                        .where(eq(platformBackupSchedules.id, 'default'))
                        .limit(1)
                )
            )

            const invitationRows = yield* attempt(
                ['member_invited'],
                storage(database, (db) =>
                    db
                        .select({
                            id: organizationInvitation.id,
                            email: organizationInvitation.email,
                        })
                        .from(organizationInvitation)
                        .where(
                            eq(
                                organizationInvitation.organizationId,
                                organizationId
                            )
                        )
                        .orderBy(desc(organizationInvitation.createdAt))
                        .limit(1)
                )
            )

            const deployed = deployedRows?.[0] ?? null
            const release = releaseRows?.[0] ?? null
            const verified = verifiedRows?.[0] ?? null
            const alert = alertRows?.[0] ?? null

            return {
                project,
                deployedService:
                    deployed === null
                        ? null
                        : {
                              serviceId: deployed.serviceId,
                              serviceName: deployed.serviceName,
                              deploymentId: deployed.deploymentId,
                          },
                firstSuccessfulRelease: release,
                verifiedAttachedDomain: verified,
                anyDomain: (anyDomainRows?.length ?? 0) > 0,
                alertRule: alert,
                backupScheduleOn: backupRows?.[0]?.enabled ?? false,
                invitation: invitationRows?.[0] ?? null,
                unverified: [...new Set(unverified)],
            } satisfies OnboardingFacts
        })
    }
}

export class OnboardingFactsRepository {
    static readonly live = OnboardingFactsRepositoryImpl
}
