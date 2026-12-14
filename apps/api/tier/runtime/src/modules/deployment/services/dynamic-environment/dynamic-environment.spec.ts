import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    dynamicEnvironmentValues,
    type DynamicEnvironmentRow,
} from './dynamic-environment'

const row = (
    overrides: Partial<DynamicEnvironmentRow> = {}
): DynamicEnvironmentRow => ({
    key: 'DATABASE_URL',
    value: '',
    serviceId: null,
    isDynamic: false,
    template: null,
    resolutionStatus: null,
    resolvedValue: null,
    resolutionError: null,
    ...overrides,
})

function refusalOf(rows: readonly DynamicEnvironmentRow[]): RuntimeInvalid {
    try {
        dynamicEnvironmentValues(rows)
    } catch (error) {
        if (!(error instanceof RuntimeInvalid)) {
            throw new Error(`expected a RuntimeInvalid, got ${String(error)}`, {
                cause: error,
            })
        }
        return error
    }
    throw new Error('expected the environment to be refused')
}

describe('dynamicEnvironmentValues', () => {
    it('emits the stored value of a non-dynamic row', () => {
        const values = dynamicEnvironmentValues([
            row({ key: 'LOG_LEVEL', value: 'debug' }),
        ])

        expect(values).toEqual({ LOG_LEVEL: 'debug' })
    })

    it('leaves a non-dynamic value untouched, including any template it holds', () => {
        const values = dynamicEnvironmentValues([
            row({ key: 'RAW', value: 'prefix-${deployer.PUBLIC_URL}' }),
        ])

        expect(values.RAW).toBe('prefix-${deployer.PUBLIC_URL}')
    })

    it('emits the persisted resolution of a resolved dynamic row, never its template or blank value', () => {
        const values = dynamicEnvironmentValues([
            row({
                key: 'DATABASE_URL',
                value: '',
                isDynamic: true,
                template:
                    'postgres://${project.DB_USER}:${DB_PASS}@db:5432/app',
                resolutionStatus: 'resolved',
                resolvedValue: 'postgres://app:s3cret@db:5432/app',
            }),
        ])

        expect(values).toEqual({
            DATABASE_URL: 'postgres://app:s3cret@db:5432/app',
        })
    })

    it('passes a resolved value through verbatim, including a deploy-time builtin', () => {
        // The project tier owns only its own references; the runtime's builtin pass
        // completes `${deployer.*}` / `${services.*}` on the assembled map. Inspecting
        // the value here would refuse a row the design means to complete later.
        const values = dynamicEnvironmentValues([
            row({
                key: 'INTERNAL_PORT',
                isDynamic: true,
                template: '${deployer.INTERNAL_PORT}',
                resolutionStatus: 'resolved',
                resolvedValue: '${deployer.INTERNAL_PORT}',
            }),
        ])

        expect(values.INTERNAL_PORT).toBe('${deployer.INTERNAL_PORT}')
    })

    it('refuses a failed dynamic row, naming the variable and the stored cause', () => {
        const error = refusalOf([
            row({
                key: 'DATABASE_URL',
                isDynamic: true,
                template: 'postgres://${project.DB_USER}@db:5432/app',
                resolutionStatus: 'failed',
                resolutionError: "Reference 'DB_USER' is missing",
            }),
        ])

        expect(error.reason).toBe(
            "Environment variable 'DATABASE_URL' is dynamic and could not be resolved: Reference 'DB_USER' is missing"
        )
        expect(error.publicMessage()).toBe(error.reason)
    })

    it('refuses a pending dynamic row with the sentence that explains the deploy graph state', () => {
        const error = refusalOf([
            row({
                key: 'DATABASE_URL',
                isDynamic: true,
                template: 'postgres://${project.DB_USER}@db:5432/app',
                resolutionStatus: 'pending',
            }),
        ])

        expect(error.reason).toBe(
            "Environment variable 'DATABASE_URL' is dynamic and its references were not resolved for this deployment (a dependency reference is resolved by the deploy graph); open the service's Variables tab to see its status"
        )
    })

    it('lets status win over a stale stored error on a pending row', () => {
        const error = refusalOf([
            row({
                key: 'DATABASE_URL',
                isDynamic: true,
                resolutionStatus: 'pending',
                resolutionError: 'a stale message from an earlier save',
            }),
        ])

        expect(error.reason).toContain('its references were not resolved')
        expect(error.reason).not.toContain('stale message')
    })

    it('treats an empty stored error as no cause at all', () => {
        const error = refusalOf([
            row({
                key: 'DATABASE_URL',
                isDynamic: true,
                resolutionStatus: 'failed',
                resolutionError: '   ',
            }),
        ])

        expect(error.reason).toContain('has not been resolved yet')
    })

    it('refuses a row marked resolved that has no persisted value', () => {
        const error = refusalOf([
            row({
                key: 'DATABASE_URL',
                isDynamic: true,
                template: 'postgres://${project.DB_USER}@db:5432/app',
                resolutionStatus: 'resolved',
                resolvedValue: null,
            }),
        ])

        expect(error.reason).toContain("Environment variable 'DATABASE_URL'")
        expect(error.reason).toContain('has not been resolved yet')
    })

    it('keeps one entry per key, the later row winning', () => {
        const values = dynamicEnvironmentValues([
            row({ key: 'API_URL', value: 'https://api.environment.example' }),
            row({
                key: 'API_URL',
                value: 'https://api.service.example',
                serviceId: 'svc-1',
            }),
        ])

        expect(values).toEqual({ API_URL: 'https://api.service.example' })
    })

    it('returns an empty map when there are no rows', () => {
        expect(dynamicEnvironmentValues([])).toEqual({})
    })
})
