import {
    planHashFor,
    type BffWrite,
    type PlanTarget,
    type WriteToolName,
} from '../plans'
import { redactSecrets, safeMessage } from '../redact'

import {
    encodeSegment,
    optionalBoolean,
    optionalId,
    optionalString,
    requiredInteger,
    requiredString,
} from './args'
import { asRecord, numberOrNull, requireRecord, stringOrNull } from './shapes'
import {
    ToolExecutionError,
    ToolInputError,
    type ToolArguments,
    type ToolContext,
    type ToolDefinition,
} from './types'

/**
 * The MCP write surface is deliberately three actions that already exist on the
 * BFF. Every one is two-phase: a call without `approve` only reads the target
 * and returns a plan plus a stable hash; a second call with `approve: true` and
 * that exact hash performs the POST once.
 *
 * Approve/reject are not exposed. The BFF would still delegate the runtime's
 * no-self-approval and role checks, but one process-wide MCP token cannot add
 * the per-human identity assurance an approval decision deserves. A triggered
 * release that the runtime parks reports `awaiting_approval` instead.
 */

type TriggerAction = Readonly<Record<string, unknown>> & {
    readonly serviceId: string
    readonly environmentId?: string
    readonly branch?: string
    readonly commitSha?: string
    readonly tag?: string
}

type RollbackAction = Readonly<Record<string, unknown>> & {
    readonly releaseId: string
    readonly targetId: string
    readonly reason?: string
}

type ScaleAction = Readonly<Record<string, unknown>> & {
    readonly serviceId: string
    readonly replicas: number
}

type PlanDraft = {
    readonly summary: string
    readonly target: PlanTarget
    readonly request: BffWrite
}

type EnvironmentFact = {
    readonly id: string | null
    readonly name: string | null
    readonly slug: string | null
    readonly requireApproval: boolean | null
}

const TRIGGER_DESCRIPTION =
    'Two-phase deployment trigger. Without approve it returns a plan (a read only, no release starts): target facts, the exact BFF request and a stable planHash. Call it again with approve: true and the same planHash to execute. The BFF and runtime still enforce project access, production approval and environment rules; a parked release is reported as awaiting_approval.'

const ROLLBACK_DESCRIPTION =
    'Two-phase rollback. Without approve it returns a plan (a read only, no release starts): the source and target release facts, the exact BFF request and a stable planHash. Call it again with approve: true and the same planHash to execute. The runtime still decides whether that release may be restored.'

const SCALE_DESCRIPTION =
    'Two-phase scale. Without approve it returns a plan (a read only, no replicas change): the service, current and requested replicas, the exact BFF request and a stable planHash. Call it again with approve: true and the same planHash to execute. The runtime still owns the access check and the result.'

export const deploymentsTriggerTool: ToolDefinition = {
    name: 'deployments.trigger',
    title: 'Plan or trigger a deployment',
    description: TRIGGER_DESCRIPTION,
    inputSchema: {
        type: 'object',
        properties: {
            serviceId: {
                type: 'string',
                description: 'Service id to deploy.',
                minLength: 1,
                maxLength: 128,
            },
            environmentId: {
                type: 'string',
                description:
                    'Target environment id. Omitted, the BFF releases to production.',
                minLength: 1,
                maxLength: 128,
            },
            branch: {
                type: 'string',
                description:
                    'Git branch to release instead of the service default. At most one of branch, commit or tag.',
                minLength: 1,
                maxLength: 255,
            },
            commit: {
                type: 'string',
                description:
                    'Git commit sha to release (mapped to the BFF body field commitSha). At most one of branch, commit or tag.',
                minLength: 4,
                maxLength: 64,
            },
            tag: {
                type: 'string',
                description:
                    'Git tag to release. At most one of branch, commit or tag.',
                minLength: 1,
                maxLength: 255,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash. Omit it (or set false) to receive a plan.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true; no write is made without it.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['serviceId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = triggerAction(args)
        return handleWrite({
            tool: 'deployments.trigger',
            args,
            context,
            action,
            describe: () => triggerPlan(context, action),
            execute: (request) => executeTrigger(context, request),
        })
    },
}

export const deploymentsRollbackTool: ToolDefinition = {
    name: 'deployments.rollback',
    title: 'Plan or roll back a deployment',
    description: ROLLBACK_DESCRIPTION,
    inputSchema: {
        type: 'object',
        properties: {
            releaseId: {
                type: 'string',
                description: 'The current release to roll back.',
                minLength: 1,
                maxLength: 128,
            },
            targetId: {
                type: 'string',
                description: 'The earlier release to restore.',
                minLength: 1,
                maxLength: 128,
            },
            reason: {
                type: 'string',
                description:
                    'Optional reason recorded with the rollback. Do not put credentials here.',
                maxLength: 500,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash. Omit it (or set false) to receive a plan.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true; no write is made without it.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['releaseId', 'targetId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = rollbackAction(args)
        return handleWrite({
            tool: 'deployments.rollback',
            args,
            context,
            action,
            describe: () => rollbackPlan(context, action),
            execute: (request) => executeRollback(context, request),
        })
    },
}

export const deploymentsScaleTool: ToolDefinition = {
    name: 'deployments.scale',
    title: 'Plan or scale a service',
    description: SCALE_DESCRIPTION,
    inputSchema: {
        type: 'object',
        properties: {
            serviceId: {
                type: 'string',
                description: 'Service id to scale.',
                minLength: 1,
                maxLength: 128,
            },
            replicas: {
                type: 'integer',
                description:
                    'Desired replica count. 0 parks the service; 100 is the BFF/runtime cap.',
                minimum: 0,
                maximum: 100,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash. Omit it (or set false) to receive a plan.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true; no write is made without it.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['serviceId', 'replicas'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = scaleAction(args)
        return handleWrite({
            tool: 'deployments.scale',
            args,
            context,
            action,
            describe: () => scalePlan(context, action),
            execute: (request) => executeScale(context, action, request),
        })
    },
}

async function handleWrite<A extends Readonly<Record<string, unknown>>>(input: {
    readonly tool: WriteToolName
    readonly args: ToolArguments
    readonly context: ToolContext
    readonly action: A
    readonly describe: () => Promise<PlanDraft>
    readonly execute: (
        request: BffWrite
    ) => Promise<Readonly<Record<string, unknown>>>
}): Promise<unknown> {
    const approve = optionalBoolean(input.args, 'approve')
    const suppliedHash = optionalId(input.args, 'planHash')

    if (approve === true) {
        if (suppliedHash === undefined) {
            throw new ToolInputError(
                'approve: true requires the planHash returned by the plan call. No write was made.'
            )
        }
        const expected = planHashFor(input.tool, input.action)
        const lookup = input.context.plans.take(
            suppliedHash,
            expected,
            input.tool
        )
        if (!lookup.ok) {
            throw new ToolExecutionError(planRefusal(lookup.reason))
        }
        const result = await input.execute(lookup.plan.request)
        return {
            mode: 'executed',
            tool: input.tool,
            planHash: lookup.plan.planHash,
            summary: lookup.plan.summary,
            target: lookup.plan.target,
            request: lookup.plan.request,
            result,
        }
    }

    if (suppliedHash !== undefined) {
        throw new ToolInputError(
            'planHash is only accepted with approve: true. Call without approve to create a plan, or pass approve: true and the planHash to execute it. No write was made.'
        )
    }

    const draft = await input.describe()
    const plan = input.context.plans.create({
        tool: input.tool,
        action: input.action,
        summary: draft.summary,
        target: draft.target,
        request: draft.request,
    })
    return {
        mode: 'plan',
        tool: input.tool,
        summary: plan.summary,
        target: plan.target,
        request: plan.request,
        planHash: plan.planHash,
        createdAt: new Date(plan.createdAt).toISOString(),
        expiresAt: new Date(plan.expiresAt).toISOString(),
        expiresInSeconds: Math.round((plan.expiresAt - plan.createdAt) / 1_000),
        next: `No write was made. To execute exactly this action, call ${input.tool} again with approve: true and planHash: "${plan.planHash}" before ${new Date(plan.expiresAt).toISOString()}.`,
    }
}

function planRefusal(reason: 'missing' | 'expired' | 'mismatch'): string {
    switch (reason) {
        case 'expired':
            return 'This write plan expired. Call the tool without approve to create a new plan. No write was made.'
        case 'mismatch':
            return 'This planHash does not match the tool and arguments. Re-run the plan and execute with the exact original arguments. No write was made.'
        case 'missing':
            return 'No active write plan matches this planHash. Plans are kept in memory only, are single-use and expire quickly; call the tool without approve to create a new plan. No write was made.'
    }
}

function triggerAction(args: ToolArguments): TriggerAction {
    const serviceId = requiredTrimmed(args, 'serviceId')
    const environmentId = optionalTrimmedId(args, 'environmentId')
    const branch = optionalFreeText(args, 'branch')
    const commit = optionalFreeText(args, 'commit')
    const tag = optionalFreeText(args, 'tag')

    const refs = [branch, commit, tag].filter(
        (value): value is string => value !== undefined
    )
    if (refs.length > 1) {
        throw new ToolInputError(
            'Use at most one of branch, commit or tag. The BFF turns branch and tag into the same source ref.'
        )
    }

    return {
        serviceId,
        ...(environmentId === undefined ? {} : { environmentId }),
        ...(branch === undefined ? {} : { branch }),
        ...(commit === undefined ? {} : { commitSha: commit }),
        ...(tag === undefined ? {} : { tag }),
    }
}

function rollbackAction(args: ToolArguments): RollbackAction {
    const reason = optionalFreeText(args, 'reason')
    return {
        releaseId: requiredTrimmed(args, 'releaseId'),
        targetId: requiredTrimmed(args, 'targetId'),
        ...(reason === undefined ? {} : { reason }),
    }
}

function scaleAction(args: ToolArguments): ScaleAction {
    return {
        serviceId: requiredTrimmed(args, 'serviceId'),
        replicas: requiredInteger(args, 'replicas'),
    }
}

async function triggerPlan(
    context: ToolContext,
    action: TriggerAction
): Promise<PlanDraft> {
    const view = requireRecord(
        await context.bff.getJson(
            `/services/${encodeSegment(action.serviceId)}`
        ),
        'service detail'
    )
    const service = asRecord(view.service)
    const project = asRecord(view.project)
    const environments = await readEnvironments(context, action.serviceId)
    const environment = environmentFact(action.environmentId, environments)
    const serviceName = safeFact(service?.name) ?? action.serviceId

    let summary = `Deploy service ${serviceName} (${action.serviceId}) to ${environment.name ?? `environment ${environment.id ?? 'unknown'}`}.`
    if (action.branch !== undefined)
        summary += ` Source: branch ${action.branch}.`
    if (action.commitSha !== undefined) {
        summary += ` Source: commit ${action.commitSha}.`
    }
    if (action.tag !== undefined) summary += ` Source: tag ${action.tag}.`
    if (environment.requireApproval === true) {
        summary +=
            ' This environment requires approval; the runtime may park the release as awaiting_approval.'
    } else if (environment.requireApproval === null) {
        summary +=
            ' The environment approval setting was not read; the runtime still applies it.'
    }
    if (action.environmentId !== undefined && environment.resolved === false) {
        summary +=
            ' The environment id was not found in this service’s environment list; the BFF will refuse it if it is invalid.'
    }

    return {
        summary,
        target: {
            service: {
                id: action.serviceId,
                name: safeFact(service?.name),
                projectId: stringOrNull(project?.id),
                projectName: safeFact(project?.name),
            },
            image: safeFact(service?.image, 500),
            environment,
            source: {
                branch: action.branch ?? null,
                commit: action.commitSha ?? null,
                tag: action.tag ?? null,
            },
        },
        request: {
            procedure: 'releases.trigger',
            method: 'POST',
            path: '/releases',
            body: {
                serviceId: action.serviceId,
                ...(action.environmentId === undefined
                    ? {}
                    : { environmentId: action.environmentId }),
                ...(action.branch === undefined
                    ? {}
                    : { branch: action.branch }),
                ...(action.commitSha === undefined
                    ? {}
                    : { commitSha: action.commitSha }),
                ...(action.tag === undefined ? {} : { tag: action.tag }),
            },
        },
    }
}

async function rollbackPlan(
    context: ToolContext,
    action: RollbackAction
): Promise<PlanDraft> {
    const [releaseBody, targetBody] = await Promise.all([
        context.bff.getJson(`/releases/run/${encodeSegment(action.releaseId)}`),
        context.bff.getJson(`/releases/run/${encodeSegment(action.targetId)}`),
    ])
    const release = releaseFacts(requireRecord(releaseBody, 'release detail'))
    const target = releaseFacts(
        requireRecord(targetBody, 'rollback target detail')
    )
    const sameService =
        release.serviceId !== null && release.serviceId === target.serviceId
    const sameEnvironment =
        release.environment !== null &&
        release.environment === target.environment

    let summary = `Roll back release ${action.releaseId} (${releaseLabel(release)}) to release ${action.targetId} (${releaseLabel(target)}, created ${target.createdAt ?? 'unknown'}).`
    if (action.reason !== undefined) summary += ` Reason: ${action.reason}.`
    if (!sameService) {
        summary +=
            ' Warning: the target belongs to a different service; the runtime will decide whether this rollback is allowed.'
    } else if (!sameEnvironment) {
        summary +=
            ' Warning: the target belongs to a different environment; the runtime will decide whether this rollback is allowed.'
    }

    return {
        summary,
        target: {
            release,
            target,
            reason: action.reason ?? null,
            sameService,
            sameEnvironment,
        },
        request: {
            procedure: 'releases.rollback',
            method: 'POST',
            path: `/releases/run/${encodeSegment(action.releaseId)}/rollback`,
            body: {
                targetId: action.targetId,
                ...(action.reason === undefined
                    ? {}
                    : { reason: action.reason }),
            },
        },
    }
}

async function scalePlan(
    context: ToolContext,
    action: ScaleAction
): Promise<PlanDraft> {
    const view = requireRecord(
        await context.bff.getJson(
            `/services/${encodeSegment(action.serviceId)}`
        ),
        'service detail'
    )
    const service = asRecord(view.service)
    const project = asRecord(view.project)
    const serviceName = safeFact(service?.name) ?? action.serviceId
    const from =
        typeof service?.replicas === 'number' &&
        Number.isInteger(service.replicas)
            ? service.replicas
            : null

    let summary = `Scale service ${serviceName} (${action.serviceId}) from ${from === null ? 'an unknown replica count' : `${String(from)} replicas`} to ${String(action.replicas)} replicas.`
    if (from === action.replicas) {
        summary +=
            ' The service already reports this desired count; the runtime still receives the scale call.'
    }

    return {
        summary,
        target: {
            service: {
                id: action.serviceId,
                name: safeFact(service?.name),
                projectId: stringOrNull(project?.id),
                projectName: safeFact(project?.name),
            },
            image: safeFact(service?.image, 500),
            replicas: { from, to: action.replicas },
            environment: null,
            scope: 'service',
        },
        request: {
            procedure: 'serviceRuntime.scale',
            method: 'POST',
            path: `/services/${encodeSegment(action.serviceId)}/runtime/scale`,
            body: { replicas: action.replicas },
        },
    }
}

async function readEnvironments(
    context: ToolContext,
    serviceId: string
): Promise<readonly EnvironmentFact[] | null> {
    try {
        const body = requireRecord(
            await context.bff.getJson(
                `/services/${encodeSegment(serviceId)}/environments`
            ),
            'service environments'
        )
        const rows = Array.isArray(body.environments) ? body.environments : []
        return rows.flatMap((row): EnvironmentFact[] => {
            const record = asRecord(row)
            if (record === null) return []
            return [
                {
                    id: stringOrNull(record.id),
                    name: safeFact(record.name, 128),
                    slug: safeFact(record.slug, 128),
                    requireApproval:
                        typeof record.requireApproval === 'boolean'
                            ? record.requireApproval
                            : null,
                },
            ]
        })
    } catch {
        // The target-fact read is best effort; the service read above already
        // proved the caller may see the service. A missing environment name
        // never blocks a plan or widens what the write may do.
        return null
    }
}

function environmentFact(
    environmentId: string | undefined,
    environments: readonly EnvironmentFact[] | null
): {
    readonly id: string | null
    readonly name: string | null
    readonly requireApproval: boolean | null
    readonly resolved: boolean | null
} {
    const match =
        environments === null
            ? undefined
            : environmentId === undefined
              ? environments.find(
                    (environment) =>
                        environment.name === 'production' ||
                        environment.slug === 'production'
                )
              : environments.find(
                    (environment) => environment.id === environmentId
                )

    return {
        id: environmentId ?? match?.id ?? null,
        name:
            match?.name ?? (environmentId === undefined ? 'production' : null),
        requireApproval: match?.requireApproval ?? null,
        resolved: environments === null ? null : match !== undefined,
    }
}

async function executeTrigger(
    context: ToolContext,
    request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.bff.postJson(request.path, request.body),
        'release trigger'
    )
    const releaseId = stringOrNull(body.releaseId)
    if (releaseId === null) {
        throw new ToolExecutionError(
            'The Deployer API returned a release trigger response without a release id.'
        )
    }
    const rawStatus = stringOrNull(body.status) ?? 'unknown'
    return {
        releaseId,
        status: safeFact(rawStatus, 64) ?? 'unknown',
        awaitingApproval: rawStatus === 'awaiting_approval',
        message: safeMessage(body.message, 500),
    }
}

async function executeRollback(
    context: ToolContext,
    request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.bff.postJson(request.path, request.body),
        'release rollback'
    )
    const releaseId = stringOrNull(body.id)
    if (releaseId === null) {
        throw new ToolExecutionError(
            'The Deployer API returned a rollback response without a release id.'
        )
    }
    return {
        releaseId,
        message: safeMessage(body.message, 500),
    }
}

async function executeScale(
    context: ToolContext,
    action: ScaleAction,
    request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.bff.postJson(request.path, request.body),
        'service scale'
    )
    const replicas = numberOrNull(body.replicas)
    if (replicas === null) {
        throw new ToolExecutionError(
            'The Deployer API returned a scale response without a replica count.'
        )
    }
    return {
        serviceId: stringOrNull(body.serviceId) ?? action.serviceId,
        serviceName: safeFact(body.serviceName),
        replicas,
        runningReplicas: numberOrNull(body.runningReplicas),
        message: safeMessage(body.message, 500),
    }
}

function releaseFacts(record: Readonly<Record<string, unknown>>): {
    readonly id: string
    readonly name: string | null
    readonly serviceId: string | null
    readonly serviceName: string | null
    readonly projectId: string | null
    readonly projectName: string | null
    readonly environment: string | null
    readonly status: string | null
    readonly image: string | null
    readonly commit: string | null
    readonly createdAt: string | null
} {
    return {
        id: stringOrNull(record.id) ?? '',
        name: safeFact(record.name),
        serviceId: stringOrNull(record.serviceId),
        serviceName: safeFact(record.serviceName),
        projectId: stringOrNull(record.projectId),
        projectName: safeFact(record.projectName),
        environment: safeFact(record.environment, 128),
        status: safeFact(record.status, 64),
        image: safeFact(record.image, 500),
        commit: safeFact(record.commit, 64),
        createdAt: safeFact(record.createdAt, 64),
    }
}

function releaseLabel(facts: {
    readonly id: string
    readonly serviceName: string | null
    readonly serviceId: string | null
    readonly environment: string | null
}): string {
    const service = facts.serviceName ?? facts.serviceId ?? facts.id
    return facts.environment === null
        ? service
        : `${service} in ${facts.environment}`
}

function safeFact(value: unknown, maxLength = 200): string | null {
    return typeof value === 'string' ? safeMessage(value, maxLength) : null
}

function requiredTrimmed(args: ToolArguments, key: string): string {
    const value = requiredString(args, key).trim()
    if (value.length === 0)
        throw new ToolInputError(`${key} must not be blank.`)
    return value
}

function optionalTrimmedId(
    args: ToolArguments,
    key: string
): string | undefined {
    const value = optionalId(args, key)?.trim()
    return value === undefined || value.length === 0 ? undefined : value
}

function optionalFreeText(
    args: ToolArguments,
    key: string
): string | undefined {
    const value = optionalString(args, key)
    return value === undefined ? undefined : freeText(value, key)
}

function freeText(value: string, field: string): string {
    const trimmed = value.trim()
    if (trimmed.length === 0) {
        throw new ToolInputError(`${field} must not be blank.`)
    }
    if (redactSecrets(trimmed) !== trimmed) {
        throw new ToolInputError(
            `${field} must not contain credential-shaped text. Remove tokens, keys or password-like values.`
        )
    }
    return trimmed
}
