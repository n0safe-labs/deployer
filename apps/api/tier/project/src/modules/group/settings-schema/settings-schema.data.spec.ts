import { describe, expect, it } from 'vitest'

import { settingsSchemaSchema } from '@deployer/project-contracts'
import type { SettingConditionView } from '@deployer/project-contracts'

import { SETTINGS_SCHEMA } from './settings-schema.data'

/** Keys a condition reads, at any depth. `has-environment`, `is-group` and `has-provider` read no setting. */
function referencedKeys(condition: SettingConditionView): string[] {
    if ('all' in condition) return condition.all.flatMap(referencedKeys)
    if ('any' in condition) return condition.any.flatMap(referencedKeys)
    if ('not' in condition) return referencedKeys(condition.not)
    if ('key' in condition) return [condition.key]
    return []
}

describe('settings schema', () => {
    const keys = SETTINGS_SCHEMA.specs.map((spec) => spec.key)

    it('parses with the wire schema', () => {
        expect(settingsSchemaSchema.safeParse(SETTINGS_SCHEMA).success).toBe(
            true
        )
    })

    it('has at least one spec', () => {
        expect(keys.length).toBeGreaterThan(0)
    })

    it('gives every spec a unique key', () => {
        expect(new Set(keys).size).toBe(keys.length)
    })

    describe('pages', () => {
        const pages = SETTINGS_SCHEMA.pages ?? []
        const paged = pages.flatMap((page) => page.keys)

        it('is version 2 and serves pages', () => {
            expect(SETTINGS_SCHEMA.version).toBe(2)
            expect(pages.length).toBeGreaterThan(0)
        })

        it('only lists keys that exist as specs', () => {
            const known = new Set(keys)
            expect(paged.filter((key) => !known.has(key))).toEqual([])
        })

        it('lists each key on at most one page', () => {
            expect(new Set(paged).size).toBe(paged.length)
        })

        it('leaves on no page exactly the keys that live on other tabs', () => {
            const onPage = new Set(paged)
            const unpaged = keys.filter((key) => !onPage.has(key))
            const otherTabs = keys.filter(
                (key) =>
                    key.startsWith('previews.') ||
                    key.startsWith('providers.allow.') ||
                    key.startsWith('statusPage.') ||
                    key === 'access.roles'
            )
            expect([...unpaged].sort()).toEqual([...otherTabs].sort())
        })
    })

    it('only names settings that exist in its conditions', () => {
        const known = new Set(keys)
        const missing = SETTINGS_SCHEMA.specs.flatMap((spec) => {
            const conditions = [
                ...(spec.requires ? [spec.requires] : []),
                ...(spec.hideWhen ? [spec.hideWhen] : []),
                ...(spec.optionRules ?? []).map((rule) => rule.availableWhen),
            ]
            return conditions
                .flatMap(referencedKeys)
                .filter((key) => !known.has(key))
                .map((key) => `${spec.key} -> ${key}`)
        })
        expect(missing).toEqual([])
    })
})
