import { describe, expect, it } from 'vitest'

import {
    ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
    ALERT_RULE_DRY_RUN_REFUSED_REASON,
    alertEvaluatorCredentialStatusSchema,
    alertRuleConditionKindSchema,
    alertRuleDryRunRefusedErrorSchema,
    alertRuleSignalKindSchema,
    alertRuleSubjectKindSchema,
} from './alerts'

describe('G09 alerts contract vocabulary', () => {
    it('extends condition and signal kinds with database and node', () => {
        expect(alertRuleSignalKindSchema.options).toContain('database')
        expect(alertRuleSignalKindSchema.options).toContain('node')
        expect(alertRuleConditionKindSchema.options).toContain('database')
        expect(alertRuleConditionKindSchema.options).toContain('node')
        expect(alertRuleConditionKindSchema.safeParse('event').success).toBe(
            true
        )
    })

    it('declares subject kinds including legacy platform_alert', () => {
        expect(alertRuleSubjectKindSchema.options).toEqual([
            'service',
            'service_environment',
            'project',
            'platform',
            'platform_alert',
        ])
    })

    it('validates honest credential status values', () => {
        expect(
            alertEvaluatorCredentialStatusSchema.parse({
                status: 'notChecked',
                envVar: 'OBSERVABILITY_BACKGROUND_API_KEY',
                checked: false,
                reason: 'missing',
                manualPath: 'scripts/provision-observability-key.ts',
                checkedAt: '2026-12-15T12:00:00.000Z',
            })
        ).toBeDefined()
        expect(
            alertEvaluatorCredentialStatusSchema.safeParse({
                status: 'healthy',
                envVar: 'OBSERVABILITY_BACKGROUND_API_KEY',
                checked: true,
                reason: null,
                manualPath: 'x',
                checkedAt: '2026-12-15T12:00:00.000Z',
            }).success
        ).toBe(false)
    })

    it('declares the typed dry-run refusal payload schema', () => {
        const parsed = alertRuleDryRunRefusedErrorSchema.parse({
            statusCode: 400,
            code: 'BAD_REQUEST',
            orpcCode: 'BAD_REQUEST',
            message: 'AlertRuleDryRunRefused',
            reason: ALERT_RULE_DRY_RUN_REFUSED_REASON,
            manualPath: ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH,
        })
        expect(parsed.reason).toBe('event_rule_not_dry_runnable')
    })
})
