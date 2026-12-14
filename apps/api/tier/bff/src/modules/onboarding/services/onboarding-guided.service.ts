import { Cause, Effect } from 'effect'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ProjectsWriteService } from '../../projects/services/projects-write.service'
import { TemplateService } from '../../template/services/template.service'
import {
    GuidedDependencyError,
    SampleTemplateUnavailableError,
} from '../onboarding.errors'

import type { OnboardingGuided, SampleTemplate } from '../onboarding.ports'

/**
 * The keys the guide prefers for its sample, in order: the smallest honest
 * app first (a status page with no secrets and no database), then other
 * no-secret system apps. Resolution is against the LIVE catalogue, so a
 * template the seeder has not published is simply skipped — and if none
 * resolve, the step refuses with `SampleTemplateUnavailable`.
 */
const SAMPLE_TEMPLATE_KEYS = [
    'uptime-kuma',
    'meilisearch',
    'plausible',
] as const

function templateOf(row: {
    readonly id: string
    readonly key: string
    readonly name: string
    readonly version: string
}): SampleTemplate {
    return {
        templateId: row.id,
        key: row.key,
        name: row.name,
        version: row.version,
        ref: `${row.key}@${row.version}`,
    }
}

function dependencyError(
    stepId: string,
    dependency: string,
    manualPath: string,
    reason: string | Cause.Cause<unknown>
): GuidedDependencyError {
    return new GuidedDependencyError({
        stepId,
        dependency,
        reason: typeof reason === 'string' ? reason : Cause.pretty(reason),
        manualPath,
    })
}

class OnboardingGuidedImpl implements OnboardingGuided {
    findSampleTemplate(): ReturnType<OnboardingGuided['findSampleTemplate']> {
        return Effect.gen(function* () {
            const templates = yield* TemplateService
            const catalogue = yield* templates
                .catalogue({ query: { limit: 250, offset: 0 } })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.fail(
                            new SampleTemplateUnavailableError({
                                reason: Cause.pretty(cause),
                                cause,
                            })
                        )
                    )
                )
            const usable = catalogue.data.filter(
                (row) =>
                    row.isSystem &&
                    row.status === 'active' &&
                    (row.kind === 'app' || row.kind === 'database')
            )
            for (const key of SAMPLE_TEMPLATE_KEYS) {
                const row = usable.find((candidate) => candidate.key === key)
                if (row !== undefined) return templateOf(row)
            }
            const fallback = usable.find((row) => row.kind === 'app')
            if (fallback !== undefined) return templateOf(fallback)
            return yield* new SampleTemplateUnavailableError({
                reason: 'the built-in catalogue has no active system app template to install as the sample',
            })
        })
    }

    createProject(
        input: Parameters<OnboardingGuided['createProject']>[0]
    ): ReturnType<OnboardingGuided['createProject']> {
        return Effect.gen(function* () {
            const projects = yield* ProjectsWriteService
            return yield* projects
                .createProject({
                    name: input.name,
                    description: input.description,
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.fail(
                            dependencyError(
                                'create_project',
                                'the project service',
                                'create the project from the Projects screen (/groups), then dismiss the guide',
                                cause
                            )
                        )
                    )
                )
        })
    }

    installSample(
        input: Parameters<OnboardingGuided['installSample']>[0]
    ): ReturnType<OnboardingGuided['installSample']> {
        return Effect.gen(function* () {
            const templates = yield* TemplateService
            const installation = yield* templates
                .install({
                    templateId: input.template.templateId,
                    version: input.template.version,
                    name: input.name,
                    projectId: input.projectId,
                    environment: 'development',
                    deploy: false,
                    env: {},
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.fail(
                            dependencyError(
                                'create_service_from_sample',
                                'the template service',
                                'create the service manually from the Templates screen (/templates), then dismiss the guide',
                                cause
                            )
                        )
                    )
                )
            if (installation.serviceId === null) {
                return yield* dependencyError(
                    'create_service_from_sample',
                    'the template service',
                    'create the service manually from the Templates screen (/templates), then dismiss the guide',
                    Cause.die(
                        new Error('the sample install returned no service id')
                    )
                )
            }
            return {
                serviceId: installation.serviceId,
                environmentId: installation.environmentId,
            }
        })
    }

    ensureEnvironment(
        input: Parameters<OnboardingGuided['ensureEnvironment']>[0]
    ): ReturnType<OnboardingGuided['ensureEnvironment']> {
        return Effect.gen({ self: this }, function* () {
            const existing = yield* this.findEnvironment(input)
            if (existing !== null) return { id: existing }
            const projects = yield* ProjectsWriteService
            yield* projects
                .createEnvironment(input.projectId, {
                    name: input.name,
                    kind: 'stable',
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.fail(
                            dependencyError(
                                'create_environment',
                                'the project service',
                                'create the environment from your project’s Environments tab, then dismiss the guide',
                                cause
                            )
                        )
                    )
                )
            const created = yield* this.findEnvironment(input)
            if (created !== null) return { id: created }
            return yield* dependencyError(
                'create_environment',
                'the project service',
                'create the environment from your project’s Environments tab, then dismiss the guide',
                Cause.die(
                    new Error(
                        'the environment was created but does not appear in the project’s environment list'
                    )
                )
            )
        })
    }

    private findEnvironment(input: {
        readonly projectId: string
        readonly name: string
    }) {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            const list = yield* projects.effect.project
                .listEnvironments({
                    params: { id: input.projectId },
                    query: {},
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.fail(
                            dependencyError(
                                'create_environment',
                                'the project service',
                                'create the environment from your project’s Environments tab, then dismiss the guide',
                                cause
                            )
                        )
                    )
                )
            const found = list.environments.find(
                (environment) => environment.name === input.name
            )
            return found?.id ?? null
        })
    }
}

export class OnboardingGuidedService {
    static readonly live = OnboardingGuidedImpl
}
