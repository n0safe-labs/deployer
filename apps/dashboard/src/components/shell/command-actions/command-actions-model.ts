import type { Permission } from '@deployer/auth'

import { matchesPaletteQuery } from '../command-menu-model'

import {
    COMMAND_ACTIONS_COPY,
    FIELD_COPY,
    type CommandFieldName,
} from './command-actions-copy'

export type CommandActionId = keyof typeof COMMAND_ACTIONS_COPY.actions
export type CommandActionRisk = 'low' | 'medium' | 'high'
export type CommandActionMode = 'confirm' | 'parameters'
export type CommandActionFormat = 'text' | 'uuid' | 'integer'

export interface CommandActionField {
    readonly name: CommandFieldName
    readonly format: CommandActionFormat
    readonly required: boolean
    readonly multiline?: boolean
    readonly mono?: boolean
    readonly initial?: string
    readonly min?: number
    readonly max?: number
    readonly maxLength?: number
}

export interface CommandAction {
    readonly id: CommandActionId
    readonly label: string
    readonly description: string
    readonly keywords: readonly string[]
    readonly risk: CommandActionRisk
    readonly riskLabel: string
    readonly permission: Permission
    readonly mode: CommandActionMode
    readonly consequence: string
    readonly confirmTitle?: string
    readonly confirmLabel: string
    readonly fields: readonly CommandActionField[]
}

export type ActionValues = Readonly<Record<string, string>>
export type ActionErrors = Record<string, string>

const UUID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Operator actions offered by the palette. Pure data: the component only
 * reads it, checks each permission through `useCan`, and opens the dialog for
 * the selected entry. Every action maps to an existing domain mutation hook.
 */
export const COMMAND_ACTION_LIST: readonly CommandAction[] = [
    {
        id: 'deploy',
        ...COMMAND_ACTIONS_COPY.actions.deploy,
        keywords: [
            'deploy',
            'release',
            'trigger',
            'start',
            'service',
            'environment',
        ],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'deployment:create',
        mode: 'parameters',
        fields: [
            {
                name: 'serviceId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'environmentId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'branch',
                format: 'text',
                required: false,
                maxLength: 255,
            },
        ],
    },
    {
        id: 'redeploy',
        ...COMMAND_ACTIONS_COPY.actions.redeploy,
        keywords: ['redeploy', 'source', 'release', 'queue'],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'deployment:create',
        mode: 'parameters',
        fields: [
            {
                name: 'releaseId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'reason',
                format: 'text',
                required: false,
                multiline: true,
                maxLength: 500,
            },
        ],
    },
    {
        id: 'rollback',
        ...COMMAND_ACTIONS_COPY.actions.rollback,
        keywords: ['rollback', 'roll back', 'restore', 'release', 'revert'],
        risk: 'high',
        riskLabel: COMMAND_ACTIONS_COPY.risks.high,
        permission: 'deployment:rollback',
        mode: 'parameters',
        fields: [
            {
                name: 'releaseId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'targetId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'reason',
                format: 'text',
                required: false,
                multiline: true,
                maxLength: 500,
            },
        ],
    },
    {
        id: 'restart',
        ...COMMAND_ACTIONS_COPY.actions.restart,
        keywords: ['restart', 'replay', 'service', 'release'],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'deployment:create',
        mode: 'parameters',
        fields: [
            {
                name: 'serviceId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
        ],
    },
    {
        id: 'scale',
        ...COMMAND_ACTIONS_COPY.actions.scale,
        keywords: ['scale', 'replicas', 'service', 'tasks'],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'service:update',
        mode: 'parameters',
        fields: [
            {
                name: 'serviceId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'replicas',
                format: 'integer',
                required: true,
                min: 0,
                max: 100,
            },
        ],
    },
    {
        id: 'approve',
        ...COMMAND_ACTIONS_COPY.actions.approve,
        keywords: ['approve', 'approval', 'release', 'decision'],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'approval:approve',
        mode: 'parameters',
        fields: [
            {
                name: 'releaseId',
                format: 'uuid',
                required: true,
                mono: true,
                maxLength: 64,
            },
            {
                name: 'comment',
                format: 'text',
                required: false,
                multiline: true,
                maxLength: 2000,
            },
        ],
    },
    {
        id: 'connect-node',
        ...COMMAND_ACTIONS_COPY.actions['connect-node'],
        keywords: ['connect', 'node', 'join', 'token', 'fleet', 'add'],
        risk: 'high',
        riskLabel: COMMAND_ACTIONS_COPY.risks.high,
        permission: 'cluster:join-token:reveal',
        mode: 'parameters',
        fields: [
            {
                name: 'ttlMinutes',
                format: 'integer',
                required: true,
                initial: '15',
                min: 1,
                max: 60,
            },
            {
                name: 'nodeId',
                format: 'text',
                required: false,
                maxLength: 128,
            },
        ],
    },
    {
        id: 'restart-web',
        ...COMMAND_ACTIONS_COPY.actions['restart-web'],
        keywords: ['restart', 'web', 'console', 'managed', 'container'],
        risk: 'medium',
        riskLabel: COMMAND_ACTIONS_COPY.risks.medium,
        permission: 'settings:manage',
        mode: 'confirm',
        fields: [],
    },
]

export const COMMAND_ACTIONS = COMMAND_ACTION_LIST.reduce(
    (map, action) => ({ ...map, [action.id]: action }),
    {} as Record<CommandActionId, CommandAction>
)

export interface CommandActionFilter {
    readonly can: (permission: string) => boolean
    readonly needle: string
}

/** The searchable text for one action, matching the palette's local filter. */
export function commandActionSearchText(action: CommandAction): string {
    return `${action.label} ${action.description} ${action.keywords.join(' ')}`
}

/** Keep only actions the caller may run whose text matches the palette needle. */
export function filterCommandActions(
    actions: readonly CommandAction[],
    filter: CommandActionFilter
): CommandAction[] {
    return actions.filter(
        (action) =>
            filter.can(action.permission) &&
            matchesPaletteQuery(commandActionSearchText(action), filter.needle)
    )
}

export function requiresConfirmation(action: CommandAction): boolean {
    return action.mode === 'confirm'
}

export function actionDialogDescription(action: CommandAction): string {
    return `${action.riskLabel} ${action.consequence}`
}

export function initialActionValues(
    action: CommandAction
): Record<string, string> {
    const values: Record<string, string> = {}
    for (const field of action.fields) values[field.name] = field.initial ?? ''
    return values
}

/** Validate one action's parameter prompt before any mutation is called. */
export function validateActionParameters(
    action: CommandAction,
    input: ActionValues
): ActionErrors {
    const errors: ActionErrors = {}
    for (const field of action.fields) {
        const copy = FIELD_COPY[field.name]
        const value = (input[field.name] ?? '').trim()
        if (field.required && value === '') {
            errors[field.name] = copy.errorRequired
            continue
        }
        if (value === '') continue
        if (field.maxLength !== undefined && value.length > field.maxLength) {
            errors[field.name] = copy.errorTooLong
            continue
        }
        if (field.format === 'uuid' && !UUID_PATTERN.test(value)) {
            errors[field.name] = copy.errorInvalid
            continue
        }
        if (field.format === 'integer') {
            const parsed = /^\d+$/.test(value) ? Number(value) : Number.NaN
            if (
                !Number.isInteger(parsed) ||
                (field.min !== undefined && parsed < field.min) ||
                (field.max !== undefined && parsed > field.max)
            ) {
                errors[field.name] = copy.errorInvalid
            }
        }
    }
    return errors
}
