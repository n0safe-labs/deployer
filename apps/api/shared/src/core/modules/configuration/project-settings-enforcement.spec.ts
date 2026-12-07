import { describe, expect, it } from 'vitest'

import { projectSettingsSchema } from '@deployer/contracts-entities'

import {
    NOT_ENFORCED_LABEL,
    PROJECT_SETTING_ENFORCEMENT,
    UNENFORCED_VISIBLE_SETTINGS,
    type ProjectSettingEnforcement,
    type ProjectSettingKey,
} from './project-settings-enforcement'

const schemaKeys = Object.keys(projectSettingsSchema.shape).sort()
const tableKeys = Object.keys(PROJECT_SETTING_ENFORCEMENT).sort()

describe('project settings enforcement registry', () => {
    it('classifies every key of the project settings schema and nothing else', () => {
        // A new setting in the contract must be classified here; otherwise the
        // UI can ship a control that claims a behaviour nothing implements.
        expect(tableKeys).toEqual(schemaKeys)
    })

    it('names a real consumer for every enforced setting', () => {
        for (const [key, setting] of Object.entries(
            PROJECT_SETTING_ENFORCEMENT
        ) as [ProjectSettingKey, ProjectSettingEnforcement][]) {
            if (!setting.enforced) continue
            expect(
                setting.readBy,
                `${key} must name the consumer that reads it`
            ).toMatch(/^[\w./-]+\.ts#[A-Za-z]\w*$/)
            expect(setting.visibleInUi).toBeTypeOf('boolean')
        }
    })

    it('gives every unenforced setting a reason worth showing', () => {
        for (const [key, setting] of Object.entries(
            PROJECT_SETTING_ENFORCEMENT
        ) as [ProjectSettingKey, ProjectSettingEnforcement][]) {
            if (setting.enforced) continue
            expect(setting.reason.trim(), `${key} needs a reason`).not.toBe('')
            expect(setting.visibleInUi).toBeTypeOf('boolean')
        }
    })

    it('pins the visible settings that must carry the "not enforced" tag', () => {
        // This is the UI contract: each of these controls renders
        // NOT_ENFORCED_LABEL until a consumer lands and the entry moves to
        // `enforced`. Changing the list is a deliberate act, not an accident.
        expect(UNENFORCED_VISIBLE_SETTINGS.slice().sort()).toEqual([
            'allowedDomains',
            'defaultStorageLimit',
            'enableBasicAuth',
            'enableEmailNotifications',
            'enableHttpsRedirect',
            'enableRollback',
            'healthCheckTimeout',
            'ipWhitelist',
            'requireApprovalForProduction',
        ])
        expect(NOT_ENFORCED_LABEL).toBe('Not enforced yet')
    })
})
