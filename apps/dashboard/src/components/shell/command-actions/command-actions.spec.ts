import { describe, expect, it } from 'vitest'

import {
    actionDialogDescription,
    COMMAND_ACTIONS,
    COMMAND_ACTION_LIST,
    filterCommandActions,
    initialActionValues,
    requiresConfirmation,
    validateActionParameters,
    type CommandAction,
} from './command-actions-model'
import {
    parseRecentCommands,
    RECENT_COMMAND_LIMIT,
    recordRecentCommand,
} from './command-recent'

const SERVICE = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'
const RELEASE = '33333333-3333-4333-8333-333333333333'
const TARGET = '44444444-4444-4444-8444-444444444444'

const allowAll = () => true
const deny =
    (...permissions: string[]) =>
    (permission: string) =>
        !permissions.includes(permission)

describe('command action registry', () => {
    it('offers the operator actions with a catalog permission each', () => {
        const ids = COMMAND_ACTION_LIST.map((action) => action.id)
        expect(ids).toEqual(
            expect.arrayContaining([
                'deploy',
                'redeploy',
                'rollback',
                'restart',
                'scale',
                'approve',
                'connect-node',
            ])
        )
        for (const action of COMMAND_ACTION_LIST) {
            expect(action.permission).toMatch(/^[a-z.]+:[a-z-]+/)
            expect(action.label.length).toBeGreaterThan(0)
            expect(action.consequence.length).toBeGreaterThan(0)
            expect(action.riskLabel).toMatch(/^Risk: /)
            expect(action.confirmLabel.length).toBeGreaterThan(0)
        }
    })

    it('filters by permission and palette needle together', () => {
        const all = filterCommandActions(COMMAND_ACTION_LIST, {
            can: allowAll,
            needle: '',
        })
        expect(all).toHaveLength(COMMAND_ACTION_LIST.length)

        const withoutRollback = filterCommandActions(COMMAND_ACTION_LIST, {
            can: deny('deployment:rollback'),
            needle: '',
        })
        expect(withoutRollback.some((action) => action.id === 'rollback')).toBe(
            false
        )
        expect(withoutRollback.some((action) => action.id === 'deploy')).toBe(
            true
        )

        const scaled = filterCommandActions(COMMAND_ACTION_LIST, {
            can: allowAll,
            needle: 'scale replicas',
        })
        expect(scaled.map((action) => action.id)).toEqual(['scale'])

        const deniedMatch = filterCommandActions(COMMAND_ACTION_LIST, {
            can: deny('cluster:join-token:reveal'),
            needle: 'join token',
        })
        expect(deniedMatch).toEqual([])
    })

    it('gates confirmation by mode and keeps risk copy on the action', () => {
        const restartWeb = COMMAND_ACTIONS['restart-web']
        expect(requiresConfirmation(restartWeb)).toBe(true)
        expect(restartWeb.mode).toBe('confirm')

        for (const action of COMMAND_ACTION_LIST) {
            expect(actionDialogDescription(action)).toContain(action.riskLabel)
            expect(actionDialogDescription(action)).toContain(
                action.consequence
            )
        }
        expect(requiresConfirmation(COMMAND_ACTIONS.scale)).toBe(false)
        expect(COMMAND_ACTIONS.rollback.risk).toBe('high')
    })

    it('starts connect-node with a 15 minute token and nothing else', () => {
        expect(initialActionValues(COMMAND_ACTIONS['connect-node'])).toEqual({
            ttlMinutes: '15',
            nodeId: '',
        })
    })
})

describe('command action parameter validation', () => {
    function errorsFor(
        action: CommandAction,
        values: Record<string, string>
    ): Record<string, string> {
        return validateActionParameters(action, values)
    }

    it('deploy requires service and environment UUIDs and bounds the branch', () => {
        expect(errorsFor(COMMAND_ACTIONS.deploy, {})).toEqual({
            serviceId: 'Enter the service id.',
            environmentId: 'Enter the environment id.',
        })
        expect(
            errorsFor(COMMAND_ACTIONS.deploy, {
                serviceId: 'not-a-uuid',
                environmentId: ENVIRONMENT,
            })
        ).toEqual({ serviceId: 'Enter a valid service id (UUID).' })
        expect(
            errorsFor(COMMAND_ACTIONS.deploy, {
                serviceId: SERVICE,
                environmentId: ENVIRONMENT,
                branch: 'x'.repeat(256),
            })
        ).toEqual({ branch: 'Use at most 255 characters.' })
        expect(
            errorsFor(COMMAND_ACTIONS.deploy, {
                serviceId: SERVICE,
                environmentId: ENVIRONMENT,
                branch: 'main',
            })
        ).toEqual({})
    })

    it('scale requires a whole number within the runtime range', () => {
        for (const replicas of ['', 'abc', '-1', '2.5', '101']) {
            expect(
                errorsFor(COMMAND_ACTIONS.scale, {
                    serviceId: SERVICE,
                    replicas,
                }).replicas
            ).toBeDefined()
        }
        expect(
            errorsFor(COMMAND_ACTIONS.scale, {
                serviceId: SERVICE,
                replicas: '0',
            })
        ).toEqual({})
        expect(
            errorsFor(COMMAND_ACTIONS.scale, {
                serviceId: SERVICE,
                replicas: '100',
            })
        ).toEqual({})
    })

    it('rollback requires both release and target UUIDs', () => {
        expect(
            errorsFor(COMMAND_ACTIONS.rollback, {
                releaseId: RELEASE,
                targetId: TARGET,
            })
        ).toEqual({})
        expect(
            errorsFor(COMMAND_ACTIONS.rollback, {
                releaseId: RELEASE,
                targetId: '',
            })
        ).toEqual({ targetId: 'Enter the target release id.' })
        expect(
            errorsFor(COMMAND_ACTIONS.rollback, {
                releaseId: RELEASE,
                targetId: 'nope',
            })
        ).toEqual({
            targetId: 'Enter a valid target release id (UUID).',
        })
    })

    it('connect-node requires a 1 to 60 minute integer and bounds the node id', () => {
        for (const ttlMinutes of ['', '0', '61', '1.5', 'ten']) {
            expect(
                errorsFor(COMMAND_ACTIONS['connect-node'], {
                    ttlMinutes,
                    nodeId: '',
                }).ttlMinutes
            ).toBeDefined()
        }
        expect(
            errorsFor(COMMAND_ACTIONS['connect-node'], {
                ttlMinutes: '60',
                nodeId: 'x'.repeat(129),
            })
        ).toEqual({ nodeId: 'Use at most 128 characters.' })
        expect(
            errorsFor(COMMAND_ACTIONS['connect-node'], {
                ttlMinutes: '15',
                nodeId: 'node-1',
            })
        ).toEqual({})
    })

    it('redeploy and approve validate their release id and optional text', () => {
        expect(
            errorsFor(COMMAND_ACTIONS.redeploy, { releaseId: RELEASE })
        ).toEqual({})
        expect(
            errorsFor(COMMAND_ACTIONS.redeploy, {
                releaseId: RELEASE,
                reason: 'x'.repeat(501),
            })
        ).toEqual({ reason: 'Use at most 500 characters.' })
        expect(
            errorsFor(COMMAND_ACTIONS.approve, {
                releaseId: RELEASE,
                comment: 'x'.repeat(2001),
            })
        ).toEqual({ comment: 'Use at most 2000 characters.' })
    })
})

describe('recent commands', () => {
    it('keeps newest first, deduplicates and bounds the list', () => {
        let list: ReturnType<typeof recordRecentCommand> = []
        const ids = COMMAND_ACTION_LIST.map((action) => action.id)
        for (const id of ids) list = recordRecentCommand(list, id)
        expect(list).toHaveLength(RECENT_COMMAND_LIMIT)
        expect(list[0]).toBe(ids.at(-1))

        const moved = recordRecentCommand(list, 'deploy')
        expect(moved[0]).toBe('deploy')
        expect(moved).toHaveLength(RECENT_COMMAND_LIMIT)
        expect(moved.filter((id) => id === 'deploy')).toHaveLength(1)
    })

    it('drops malformed, unknown and duplicate stored entries', () => {
        expect(
            parseRecentCommands([
                'scale',
                'unknown',
                'scale',
                42,
                null,
                'deploy',
            ])
        ).toEqual(['scale', 'deploy'])
        expect(parseRecentCommands({ not: 'an array' })).toEqual([])
        expect(parseRecentCommands(null)).toEqual([])
        expect(
            parseRecentCommands([
                'deploy',
                'redeploy',
                'rollback',
                'restart',
                'scale',
                'approve',
                'connect-node',
                'restart-web',
                'extra',
            ])
        ).toHaveLength(RECENT_COMMAND_LIMIT)
    })
})
