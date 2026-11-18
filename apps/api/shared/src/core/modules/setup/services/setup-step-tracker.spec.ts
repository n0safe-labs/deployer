import { describe, expect, it } from 'vitest'

import { SetupStepTracker } from './setup-step-tracker'

/**
 * The terminal `error` is the only thing the wizard shows when a run stops, so it
 * must name the step that stopped — a bare reason leaves the operator reading the
 * whole log to find where provisioning gave up.
 */
describe('SetupStepTracker.abortEvent', () => {
    it('names the failed step and keeps the reason', () => {
        const tracker = new SetupStepTracker()
        tracker.start('run_migrations', 'Run migrations', 'applies the schema')
        tracker.fail('run_migrations', 'relation "user" does not exist')

        expect(tracker.abortEvent('relation "user" does not exist')).toEqual({
            type: 'error',
            message: 'Run migrations failed: relation "user" does not exist',
        })
    })

    it('passes a run that failed outside any step through unchanged', () => {
        const tracker = new SetupStepTracker()

        expect(tracker.abortEvent('the API stream never answered')).toEqual({
            type: 'error',
            message: 'the API stream never answered',
        })
    })
})
