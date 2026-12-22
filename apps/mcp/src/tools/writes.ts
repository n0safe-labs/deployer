import {
    approvalBindingFor,
    sameApprovalBinding,
} from '../lib/approval-binding'
import {
    APPROVAL_PATH,
    requestActionApproval,
    requireActionApproval,
} from '../lib/approval-flow'
import {
    planHashFor,
    type BffWrite,
    type PlanTarget,
    type WriteToolName,
} from '../lib/plans'
import { redactSecrets, safeMessage } from '../lib/redact'

import {
    encodeSegment,
    optionalBoolean,
    optionalId,
    optionalString,
    requiredInteger,
    requiredString,
} from './args'
import {
    asRecord,
    numberOr,
    numberOrNull,
    requireRecord,
    stringOrNull,
} from './shapes'
import {
    ToolExecutionError,
    ToolInputError,
    type ToolArguments,
    type ToolContext,
    type ToolDefinition,
} from './types'

/**
 * The MCP write surface delegates to BFF routes. Every write is two-phase AND
 * action-bound-approved: a call without `approve` reads the target, asks the
 * BFF to create a pending approval request for the exact action binding
 * (`POST /approvals/action`), and returns a plan plus a stable hash; a second
 * call with `approve: true` and that exact hash asks the BFF/identity to
 * consume that approval (`POST /approvals/require-action`) before performing
 * the POST once.
 *
 * There is no model self-approval: approve/reject/decide are not exposed. The
 * MCP token is process-wide and cannot supply the per-human identity assurance
 * a decision deserves, so a different human approves the exact action with
 * their own passkey in the dashboard. `approve: true` alone never writes. A
 * triggered release that the runtime parks still reports `awaiting_approval`.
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

type CancelAction = Readonly<Record<string, unknown>> & {
    readonly releaseId: string
    readonly reason?: string
}

type RetryAction = Readonly<Record<string, unknown>> & {
    readonly releaseId: string
}

type PromoteAction = Readonly<Record<string, unknown>> & {
    readonly releaseId: string
    readonly environmentId: string
    readonly note?: string
}

type ReleaseSetCreateAction = Readonly<Record<string, unknown>> & {
    readonly serviceIds: readonly string[]
    readonly environment: string
    readonly environmentId?: string
    readonly idempotencyKey?: string
}

type ReleaseSetRollbackAction = Readonly<Record<string, unknown>> & {
    readonly releaseSetId: string
    readonly reason?: string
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
    'Two-phase deployment trigger. Without approve it returns a plan (a read only, no release starts): target facts, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool). After they approve, call it again with approve: true and the same planHash to consume the approval and execute once. approve: true alone does not write. The BFF and runtime still enforce project access, production approval and environment rules; a parked release is reported as awaiting_approval.'

const ROLLBACK_DESCRIPTION =
    'Two-phase rollback. Without approve it returns a plan (a read only, no release starts): the source and target release facts, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool). After they approve, call it again with approve: true and the same planHash to consume the approval and execute once. The runtime still decides whether that release may be restored.'

const SCALE_DESCRIPTION =
    'Two-phase scale. Without approve it returns a plan (a read only, no replicas change): the service, current and requested replicas, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool). After they approve, call it again with approve: true and the same planHash to consume the approval and execute once. The runtime still owns the access check and the result.'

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
                    'Target environment id. Required: the BFF never defaults to production.',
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
        required: ['serviceId', 'environmentId'],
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

export const deploymentsCancelTool: ToolDefinition = {
    name: 'deployments.cancel',
    title: 'Plan or cancel a deployment',
    description:
        'Two-phase cancel. Without approve it returns a plan (a read only, nothing is cancelled): the release facts, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool); then call it again with approve: true and the same planHash to consume the approval and execute once. approve: true alone does not write. The runtime decides whether the release may still be cancelled.',
    inputSchema: {
        type: 'object',
        properties: {
            releaseId: {
                type: 'string',
                description: 'The release to cancel.',
                minLength: 1,
                maxLength: 128,
            },
            reason: {
                type: 'string',
                description:
                    'Optional reason recorded with the cancel. Do not put credentials here.',
                maxLength: 500,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['releaseId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = cancelAction(args)
        return handleWrite({
            tool: 'deployments.cancel',
            args,
            context,
            action,
            describe: () => cancelPlan(context, action),
            execute: (request) => executeCancel(context, action, request),
        })
    },
}

export const deploymentsRetryTool: ToolDefinition = {
    name: 'deployments.retry',
    title: 'Plan or retry a deployment',
    description:
        'Two-phase retry. Without approve it returns a plan (a read only, no release starts): the failed release facts, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool); then call it again with approve: true and the same planHash to consume the approval and execute once. approve: true alone does not write.',
    inputSchema: {
        type: 'object',
        properties: {
            releaseId: {
                type: 'string',
                description: 'The failed or cancelled release to retry.',
                minLength: 1,
                maxLength: 128,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['releaseId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = retryAction(args)
        return handleWrite({
            tool: 'deployments.retry',
            args,
            context,
            action,
            describe: () => retryPlan(context, action),
            execute: (request) => executeRetry(context, action, request),
        })
    },
}

export const deploymentsPromoteTool: ToolDefinition = {
    name: 'deployments.promote',
    title: 'Plan or promote a deployment',
    description:
        'Two-phase promote. Without approve it returns a plan (a read only, no release starts): the source release, the target environment, the exact BFF request, a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool); then call it again with approve: true and the same planHash to consume the approval and execute once. approve: true alone does not write. Nothing is rebuilt: the target deploys the same image and digest.',
    inputSchema: {
        type: 'object',
        properties: {
            releaseId: {
                type: 'string',
                description: 'The successful release whose build is promoted.',
                minLength: 1,
                maxLength: 128,
            },
            environmentId: {
                type: 'string',
                description:
                    'Target environment id (a project environment, not a name).',
                minLength: 1,
                maxLength: 128,
            },
            note: {
                type: 'string',
                description: 'Optional note recorded with the promotion.',
                maxLength: 500,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['releaseId', 'environmentId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = promoteAction(args)
        return handleWrite({
            tool: 'deployments.promote',
            args,
            context,
            action,
            describe: () => promotePlan(context, action),
            execute: (request) => executePromote(context, action, request),
        })
    },
}

export const releaseSetsCreateTool: ToolDefinition = {
    name: 'releaseSets.create',
    title: 'Plan or create a release set',
    description:
        'Two-phase release set. Without approve it reads every named service and returns a plan (no release starts), a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool); then call it again with approve: true and the same planHash to consume the approval and create the set once. approve: true alone does not write. A production environment may park members for approval.',
    inputSchema: {
        type: 'object',
        properties: {
            serviceIds: {
                type: 'array',
                description: 'Services to release together (1-50).',
                items: { type: 'string', minLength: 1, maxLength: 128 },
            },
            environment: {
                type: 'string',
                description: 'Target environment name or slug.',
                minLength: 1,
                maxLength: 128,
            },
            environmentId: {
                type: 'string',
                description: 'Target environment id (skips name resolution).',
                minLength: 1,
                maxLength: 128,
            },
            idempotencyKey: {
                type: 'string',
                description:
                    'Repeat a create with the same key; the runtime answers with the same set.',
                minLength: 8,
                maxLength: 200,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['serviceIds', 'environment'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = releaseSetCreateAction(args)
        return handleWrite({
            tool: 'releaseSets.create',
            args,
            context,
            action,
            describe: () => releaseSetCreatePlan(context, action),
            execute: (request) => executeReleaseSetCreate(context, request),
        })
    },
}

export const releaseSetsRollbackTool: ToolDefinition = {
    name: 'releaseSets.rollback',
    title: 'Plan or roll back a release set',
    description:
        'Two-phase set rollback. Without approve it reads the set and returns a plan (no release starts), a stable planHash and a pending action-bound approval request. A different human must approve that exact action with their passkey in the dashboard (the MCP server has no approve/decide tool); then call it again with approve: true and the same planHash to consume the approval and restore every member to its previous release once. approve: true alone does not write.',
    inputSchema: {
        type: 'object',
        properties: {
            releaseSetId: {
                type: 'string',
                description: 'The release set to roll back.',
                minLength: 1,
                maxLength: 128,
            },
            reason: {
                type: 'string',
                description: 'Optional reason recorded with the rollback.',
                maxLength: 500,
            },
            approve: {
                type: 'boolean',
                description:
                    'Set true only to execute the plan named by planHash.',
            },
            planHash: {
                type: 'string',
                description:
                    'The planHash returned by the plan call. Required with approve: true.',
                minLength: 1,
                maxLength: 128,
            },
        },
        required: ['releaseSetId'],
        additionalProperties: false,
    },
    annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    async handler(args, context) {
        const action = releaseSetRollbackAction(args)
        return handleWrite({
            tool: 'releaseSets.rollback',
            args,
            context,
            action,
            describe: () => releaseSetRollbackPlan(context, action),
            execute: (request, action) =>
                executeReleaseSetRollback(context, action, request),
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
        request: BffWrite,
        action: A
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
        const peek = input.context.plans.peek(
            suppliedHash,
            expected,
            input.tool
        )
        if (!peek.ok) {
            throw new ToolExecutionError(planRefusal(peek.reason))
        }
        const binding = approvalBindingFor(input.tool, input.action)
        if (!sameApprovalBinding(peek.plan.approval, binding)) {
            throw new ToolExecutionError(
                'The stored plan approval binding does not match the current action. Re-run the plan and execute with the exact original arguments. No write was made.'
            )
        }
        await requireActionApproval(input.context, binding)
        const lookup = input.context.plans.take(
            suppliedHash,
            expected,
            input.tool
        )
        if (!lookup.ok) {
            throw new ToolExecutionError(planRefusal(lookup.reason))
        }
        const result = await input.execute(lookup.plan.request, input.action)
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
    const approval = await requestActionApproval(input.context, {
        tool: input.tool,
        action: input.action,
        summary: draft.summary,
    })
    const plan = input.context.plans.create({
        tool: input.tool,
        action: input.action,
        summary: draft.summary,
        target: draft.target,
        request: draft.request,
        approval,
    })
    const expiresAt = new Date(plan.expiresAt).toISOString()
    return {
        mode: 'plan',
        tool: input.tool,
        summary: plan.summary,
        target: plan.target,
        request: plan.request,
        planHash: plan.planHash,
        approval: {
            actionType: plan.approval.actionType,
            actionId: plan.approval.actionId,
            resourceHash: plan.approval.resourceHash,
            actionHash: plan.approval.actionHash,
            requestId: plan.approval.requestId,
            status: 'pending',
            approvalPath: APPROVAL_PATH,
        },
        createdAt: new Date(plan.createdAt).toISOString(),
        expiresAt,
        expiresInSeconds: Math.round((plan.expiresAt - plan.createdAt) / 1_000),
        next: `No write was made. This action needs approval by a different human in the dashboard (${APPROVAL_PATH}); the MCP server has no approve/decide tool. After they approve the exact action with their passkey, call ${input.tool} again with approve: true and planHash: "${plan.planHash}" before ${expiresAt}. approve: true alone does not write.`,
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
    const environmentId = requiredTrimmed(args, 'environmentId')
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
        environmentId,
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

function cancelAction(args: ToolArguments): CancelAction {
    const reason = optionalFreeText(args, 'reason')
    return {
        releaseId: requiredTrimmed(args, 'releaseId'),
        ...(reason === undefined ? {} : { reason }),
    }
}

function retryAction(args: ToolArguments): RetryAction {
    return { releaseId: requiredTrimmed(args, 'releaseId') }
}

function promoteAction(args: ToolArguments): PromoteAction {
    const note = optionalFreeText(args, 'note')
    return {
        releaseId: requiredTrimmed(args, 'releaseId'),
        environmentId: requiredTrimmed(args, 'environmentId'),
        ...(note === undefined ? {} : { note }),
    }
}

function releaseSetCreateAction(args: ToolArguments): ReleaseSetCreateAction {
    const raw = args.serviceIds
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) {
        throw new ToolInputError(
            'serviceIds must be an array with between 1 and 50 ids.'
        )
    }
    const serviceIds = raw.map((value) => {
        if (typeof value !== 'string' || value.trim().length === 0) {
            throw new ToolInputError(
                'every serviceIds entry must be a non-empty string.'
            )
        }
        return value.trim()
    })
    if (new Set(serviceIds).size !== serviceIds.length) {
        throw new ToolInputError('serviceIds must not contain duplicates.')
    }
    const environmentId = optionalTrimmedId(args, 'environmentId')
    const idempotencyKey = optionalFreeText(args, 'idempotencyKey')
    return {
        serviceIds,
        environment: requiredTrimmed(args, 'environment'),
        ...(environmentId === undefined ? {} : { environmentId }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
    }
}

function releaseSetRollbackAction(
    args: ToolArguments
): ReleaseSetRollbackAction {
    const reason = optionalFreeText(args, 'reason')
    return {
        releaseSetId: requiredTrimmed(args, 'releaseSetId'),
        ...(reason === undefined ? {} : { reason }),
    }
}

async function cancelPlan(
    context: ToolContext,
    action: CancelAction
): Promise<PlanDraft> {
    const release = releaseFacts(
        requireRecord(
            await context.sdk.releases.get({
                params: { id: action.releaseId },
            }),
            'release detail'
        )
    )
    let summary = `Cancel release ${action.releaseId} (${releaseLabel(release)}, status ${release.status ?? 'unknown'}).`
    if (action.reason !== undefined) summary += ` Reason: ${action.reason}.`
    return {
        summary,
        target: { release, reason: action.reason ?? null },
        request: {
            procedure: 'releases.cancel',
            method: 'POST',
            path: `/releases/run/${encodeSegment(action.releaseId)}/cancel`,
            body: {
                ...(action.reason === undefined
                    ? {}
                    : { reason: action.reason }),
            },
        },
    }
}

async function retryPlan(
    context: ToolContext,
    action: RetryAction
): Promise<PlanDraft> {
    const release = releaseFacts(
        requireRecord(
            await context.sdk.releases.get({
                params: { id: action.releaseId },
            }),
            'release detail'
        )
    )
    return {
        summary: `Retry release ${action.releaseId} (${releaseLabel(release)}, status ${release.status ?? 'unknown'}), starting a new release from the same source.`,
        target: { release },
        request: {
            procedure: 'releases.retry',
            method: 'POST',
            path: `/releases/run/${encodeSegment(action.releaseId)}/retry`,
            body: {},
        },
    }
}

async function promotePlan(
    context: ToolContext,
    action: PromoteAction
): Promise<PlanDraft> {
    const release = releaseFacts(
        requireRecord(
            await context.sdk.releases.get({
                params: { id: action.releaseId },
            }),
            'release detail'
        )
    )
    const environments =
        release.serviceId === null
            ? null
            : await readEnvironments(context, release.serviceId)
    const environment = environmentFact(action.environmentId, environments)
    let summary = `Promote release ${action.releaseId} (${releaseLabel(release)}) to ${environment.name ?? `environment ${action.environmentId}`}.`
    if (action.note !== undefined) summary += ` Note: ${action.note}.`
    if (environment.resolved === false) {
        summary +=
            ' The environment id was not found in this service’s environment list; the BFF will refuse it if it is invalid.'
    }
    return {
        summary,
        target: {
            release,
            environment,
            note: action.note ?? null,
        },
        request: {
            procedure: 'releases.promote',
            method: 'POST',
            path: `/releases/run/${encodeSegment(action.releaseId)}/promote`,
            body: {
                environmentId: action.environmentId,
                ...(action.note === undefined ? {} : { note: action.note }),
            },
        },
    }
}

async function releaseSetCreatePlan(
    context: ToolContext,
    action: ReleaseSetCreateAction
): Promise<PlanDraft> {
    const services = await Promise.all(
        action.serviceIds.map(async (serviceId) => {
            const view = requireRecord(
                await context.sdk.services.get({ params: { serviceId } }),
                'service detail'
            )
            const service = asRecord(view.service)
            const project = asRecord(view.project)
            return {
                id: serviceId,
                name: safeFact(service?.name),
                projectId: stringOrNull(project?.id),
                projectName: safeFact(project?.name),
            }
        })
    )
    const environmentName = action.environment
    return {
        summary: `Release ${String(services.length)} service(s) together in ${environmentName} as one release set: ${services.map((service) => service.name ?? service.id).join(', ')}.`,
        target: {
            services,
            environment: {
                name: environmentName,
                id: action.environmentId ?? null,
            },
            serviceCount: services.length,
        },
        request: {
            procedure: 'releases.createSet',
            method: 'POST',
            path: '/release-sets',
            body: {
                serviceIds: action.serviceIds,
                environment: action.environment,
                ...(action.environmentId === undefined
                    ? {}
                    : { environmentId: action.environmentId }),
                ...(action.idempotencyKey === undefined
                    ? {}
                    : { idempotencyKey: action.idempotencyKey }),
            },
        },
    }
}

async function releaseSetRollbackPlan(
    context: ToolContext,
    action: ReleaseSetRollbackAction
): Promise<PlanDraft> {
    const set = requireRecord(
        await context.sdk.releases.getSet({
            params: { releaseSetId: action.releaseSetId },
        }),
        'release set detail'
    )
    const progress = asRecord(set.progress)
    const total = numberOr(progress?.total, 0)
    const succeeded = numberOr(progress?.succeeded, 0)
    let summary = `Roll back release set ${action.releaseSetId} (${String(succeeded)}/${String(total)} succeeded, status ${stringOrNull(set.status) ?? 'unknown'}).`
    if (action.reason !== undefined) summary += ` Reason: ${action.reason}.`
    return {
        summary,
        target: {
            releaseSetId: action.releaseSetId,
            projectId: stringOrNull(set.projectId),
            environment: safeFact(set.environment, 128),
            status: stringOrNull(set.status),
            progress: progress ?? null,
            reason: action.reason ?? null,
        },
        request: {
            procedure: 'releases.rollbackSet',
            method: 'POST',
            path: `/release-sets/${encodeSegment(action.releaseSetId)}/rollback`,
            body: {
                ...(action.reason === undefined
                    ? {}
                    : { reason: action.reason }),
            },
        },
    }
}

async function executeCancel(
    context: ToolContext,
    action: CancelAction,
    _request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.sdk.releases.cancel({
            params: { id: action.releaseId },
            ...(action.reason === undefined
                ? {}
                : { body: { reason: action.reason } }),
        }),
        'release cancel'
    )
    return {
        releaseId: stringOrNull(body.id),
        message: safeMessage(body.message, 500),
    }
}

async function executeRetry(
    context: ToolContext,
    action: RetryAction,
    _request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.sdk.releases.retry({
            params: { id: action.releaseId },
        }),
        'release retry'
    )
    return {
        releaseId: stringOrNull(body.id),
        message: safeMessage(body.message, 500),
    }
}

async function executePromote(
    context: ToolContext,
    action: PromoteAction,
    _request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = requireRecord(
        await context.sdk.releases.promote({
            params: { id: action.releaseId },
            body: {
                environmentId: action.environmentId,
                ...(action.note === undefined ? {} : { note: action.note }),
            },
        }),
        'release promote'
    )
    return {
        releaseId: stringOrNull(body.id),
        message: safeMessage(body.message, 500),
    }
}

async function executeReleaseSetCreate(
    context: ToolContext,
    request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const body = request.body as ReleaseSetCreateAction
    const set = requireRecord(
        await context.sdk.releases.createSet({
            serviceIds: [...body.serviceIds],
            environment: body.environment,
            ...(body.environmentId === undefined
                ? {}
                : { environmentId: body.environmentId }),
            ...(body.idempotencyKey === undefined
                ? {}
                : { idempotencyKey: body.idempotencyKey }),
        }),
        'release set'
    )
    return {
        releaseSetId: stringOrNull(set.id),
        status: stringOrNull(set.status),
        progress: set.progress ?? null,
    }
}

async function executeReleaseSetRollback(
    context: ToolContext,
    action: ReleaseSetRollbackAction,
    _request: BffWrite
): Promise<Readonly<Record<string, unknown>>> {
    const result = requireRecord(
        await context.sdk.releases.rollbackSet({
            params: { releaseSetId: action.releaseSetId },
            ...(action.reason === undefined
                ? {}
                : { body: { reason: action.reason } }),
        }),
        'release set rollback'
    )
    return {
        releaseSetId: stringOrNull(result.releaseSetId),
        status: stringOrNull(result.status),
        rolledBack: Array.isArray(result.rolledBack)
            ? result.rolledBack.length
            : 0,
        failed: Array.isArray(result.failed) ? result.failed.length : 0,
        message: safeMessage(result.message, 500),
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
