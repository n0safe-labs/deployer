import { describe, expect, it } from 'vitest'

import { SERVICE_RUNNER_TYPES } from '@deployer/contracts-common'

import {
    buildConfigDraft,
    buildConfigFields,
    runnerConfigSchemaById,
    SERVICE_RUNNER_BUILD_FIELDS,
} from '@/entities/service.schema'

/**
 * PROJ-045: the build tab edits the runner contract the service row stores.
 * The saved schema (`runnerConfigSchemaById`) is the validator, so the form's
 * catalogue must never be able to produce a config it refuses.
 */
describe('service runner build fields', () => {
    it('covers every runner the entity can store', () => {
        for (const runnerId of SERVICE_RUNNER_TYPES) {
            expect(SERVICE_RUNNER_BUILD_FIELDS[runnerId]).toBeDefined()
        }
    })

    it('builds a config the saved schema accepts for every editable runner', () => {
        for (const runnerId of SERVICE_RUNNER_TYPES) {
            if (buildConfigFields(runnerId).length === 0) continue
            const parsed = runnerConfigSchemaById[runnerId].safeParse(
                buildConfigDraft(runnerId)
            )
            expect(
                parsed.success ? null : parsed.error.issues,
                runnerId
            ).toBeNull()
        }
    })

    it('seeds required fields so an untouched form can save', () => {
        for (const runnerId of SERVICE_RUNNER_TYPES) {
            for (const field of buildConfigFields(runnerId)) {
                if (!field.required) continue
                expect(
                    field.fixedValue !== undefined ||
                        field.defaultValue !== undefined,
                    `${runnerId}.${field.key}`
                ).toBe(true)
            }
        }
    })

    it('keeps stored values the target runner accepts and drops the rest', () => {
        const draft = buildConfigDraft('compose', {
            strategy: 'recreate',
            appName: 'shop',
            startCommand: 'bun run start',
            ports: [3000],
        })

        expect(draft).toMatchObject({ strategy: 'recreate', appName: 'shop' })
        // `startCommand`/`ports` are not compose fields and the compose schema is
        // strict: keeping them would make the save fail.
        expect(draft).not.toHaveProperty('startCommand')
        expect(draft).not.toHaveProperty('ports')
    })

    it('pins the static strategy the schema fixes', () => {
        expect(
            buildConfigDraft('static', { strategy: 'rolling' }).strategy
        ).toBe('recreate')
    })

    it('leaves an uneditable mock config untouched', () => {
        const stored = { engine: 'prism', previewOnly: true }
        expect(buildConfigDraft('mock', stored)).toEqual(stored)
        expect(buildConfigFields('mock')).toEqual([])
    })
})
