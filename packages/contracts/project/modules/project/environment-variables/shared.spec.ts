import { describe, expect, it } from 'vitest'

import {
    MASKED_ENV_VALUE,
    environmentVariableCreateInputSchema,
    environmentVariableEntrySchema,
    environmentVariableInputSchema,
    environmentVariableUpdateInputSchema,
} from './shared'

/**
 * The write boundary for a secret: a clear-text secret can never be persisted.
 * The value is either a real value (`null` keeps the stored one) — never the
 * mask sentinel and never empty, both of which would be stored unmasked.
 */
describe('environment variable input', () => {
    const accept = (value: unknown) =>
        environmentVariableInputSchema.safeParse(value).success

    it('accepts a real secret value, and null to keep the stored one', () => {
        expect(
            accept({ key: 'TOKEN', value: 'tok_live', isSecret: true })
        ).toBe(true)
        expect(accept({ key: 'TOKEN', value: null, isSecret: true })).toBe(true)
    })

    it('rejects the mask sentinel as a secret value', () => {
        expect(
            accept({ key: 'TOKEN', value: MASKED_ENV_VALUE, isSecret: true })
        ).toBe(false)
    })

    it('rejects an empty secret value', () => {
        expect(accept({ key: 'TOKEN', value: '', isSecret: true })).toBe(false)
    })

    it('leaves a non-secret value alone', () => {
        expect(
            accept({
                key: 'LOG_LEVEL',
                value: MASKED_ENV_VALUE,
                isSecret: false,
            })
        ).toBe(true)
    })

    it('accepts a preview override, null to keep it, and empty to remove it (PROJ-034)', () => {
        expect(
            accept({
                key: 'DATABASE_URL',
                value: 'postgres://prod',
                previewValue: 'postgres://preview',
            })
        ).toBe(true)
        expect(
            accept({ key: 'DATABASE_URL', value: null, previewValue: null })
        ).toBe(true)
        expect(
            accept({ key: 'DATABASE_URL', value: null, previewValue: '' })
        ).toBe(true)
    })

    it('never accepts the mask sentinel as a preview value', () => {
        expect(
            accept({
                key: 'DATABASE_URL',
                value: 'postgres://prod',
                previewValue: MASKED_ENV_VALUE,
            })
        ).toBe(false)
    })

    it('accepts the preview-only flag', () => {
        const parsed = environmentVariableInputSchema.parse({
            key: 'PREVIEW_ONLY',
            value: 'x',
            isPreview: true,
        })
        expect(parsed.isPreview).toBe(true)
        expect(
            environmentVariableInputSchema.parse({ key: 'K', value: 'x' })
                .isPreview
        ).toBe(false)
    })
})

/**
 * Dynamic variables reuse the `${ … }` grammar the resolver already owns (the
 * editor's form); the platform also accepts `${{ … }}`, so both must pass the
 * same balance check. The write boundary only refuses shapes that can never
 * resolve; the resolver validates the reference itself.
 */
describe('dynamic environment variables', () => {
    const create = (over: Record<string, unknown> = {}) => ({
        key: 'DATABASE_URL',
        value: '',
        isDynamic: true,
        template: 'postgres://${DB_USER}:${DB_PASS}@db:5432/app',
        ...over,
    })

    it('refuses a dynamic row without a template', () => {
        const result = environmentVariableInputSchema.safeParse({
            key: 'DATABASE_URL',
            value: null,
            isDynamic: true,
        })
        expect(result.success).toBe(false)
        if (result.success) return
        expect(result.error.issues[0]).toMatchObject({
            path: ['template'],
            message:
                'a dynamic variable needs a template, e.g. "${DATABASE_URL}"',
        })
        expect(
            environmentVariableCreateInputSchema.safeParse(
                create({ template: undefined })
            ).success
        ).toBe(false)
        expect(
            environmentVariableCreateInputSchema.safeParse(
                create({ template: '   ' })
            ).success
        ).toBe(false)
        expect(
            environmentVariableUpdateInputSchema.safeParse({
                isDynamic: true,
            }).success
        ).toBe(false)
    })

    it('refuses a fixed row that still carries a template', () => {
        for (const parse of [
            environmentVariableInputSchema.safeParse({
                key: 'DATABASE_URL',
                value: 'postgres://db',
                template: '${DB_HOST}',
            }),
            environmentVariableCreateInputSchema.safeParse(
                create({ isDynamic: false })
            ),
            environmentVariableUpdateInputSchema.safeParse({
                template: '${{ DB_HOST }}',
            }),
        ]) {
            expect(parse.success).toBe(false)
            if (!parse.success) {
                expect(parse.error.issues[0]?.path).toEqual(['template'])
                expect(parse.error.issues[0]?.message).toBe(
                    'a fixed value cannot carry a template; set isDynamic to true'
                )
            }
        }
        // An explicit null is the "clear it" signal and stays legal.
        expect(
            environmentVariableInputSchema.safeParse({
                key: 'DATABASE_URL',
                value: 'postgres://db',
                template: null,
            }).success
        ).toBe(true)
    })

    it('refuses an unclosed reference in either spelling', () => {
        expect(
            environmentVariableCreateInputSchema.safeParse(
                create({ template: 'postgres://${DB_HOST' })
            ).success
        ).toBe(false)
        expect(
            environmentVariableCreateInputSchema.safeParse(
                create({ template: 'postgres://${{ DB_HOST' })
            ).success
        ).toBe(false)
        expect(
            environmentVariableUpdateInputSchema.safeParse({
                isDynamic: true,
                template: '${DB_HOST} and ${DB_PORT',
            }).success
        ).toBe(false)
        const result = environmentVariableCreateInputSchema.safeParse(
            create({ template: '${DB_HOST' })
        )
        expect(result.success).toBe(false)
        if (result.success) return
        expect(result.error.issues[0]).toMatchObject({
            path: ['template'],
            message:
                'a reference starts with ${ and ends with }, and one is unclosed',
        })
    })

    it('refuses an empty reference in either spelling', () => {
        for (const template of [
            'prefix ${} suffix',
            'prefix ${   } suffix',
            'prefix ${{ }} suffix',
        ]) {
            expect(
                environmentVariableCreateInputSchema.safeParse(
                    create({ template })
                ).success
            ).toBe(false)
        }
    })

    it('accepts a valid dynamic create input', () => {
        const parsed = environmentVariableCreateInputSchema.parse(create())
        expect(parsed.isDynamic).toBe(true)
        expect(parsed.template).toBe(
            'postgres://${DB_USER}:${DB_PASS}@db:5432/app'
        )
    })

    it('accepts both brace spellings, mixed', () => {
        for (const template of [
            'postgres://${DB_USER}:${DB_PASS}@db:5432/app',
            'postgres://${{ DB_USER }}:${{ DB_PASS }}@db:5432/app',
            '${project.DB_HOST}:${{ env.DB_PORT }}',
            'plain text with a literal } brace and no reference',
        ]) {
            expect(
                environmentVariableCreateInputSchema.safeParse(
                    create({ template })
                ).success
            ).toBe(true)
        }
    })

    it('defaults a fixed create to isDynamic false', () => {
        const parsed = environmentVariableCreateInputSchema.parse({
            key: 'LOG_LEVEL',
            value: 'info',
        })
        expect(parsed.isDynamic).toBe(false)
        expect(parsed.template).toBeUndefined()
    })

    it('reads every dynamic field, and refuses an unknown resolution status', () => {
        const entry = {
            serviceId: null,
            id: '00000000-0000-4000-8000-000000000000',
            key: 'DATABASE_URL',
            isSecret: true,
            value: null,
            ref: 'env:00000000-0000-4000-8000-000000000000',
            masked: MASKED_ENV_VALUE,
            hasValue: true,
            description: null,
            previewValue: null,
            hasPreviewValue: false,
            isPreview: false,
            isDynamic: true,
            template: 'postgres://${DB_USER}@db:5432/app',
            resolutionStatus: 'resolved',
            resolutionError: null,
            lastResolved: '2026-01-01T00:00:00.000Z',
            references: [
                {
                    type: 'environment',
                    id: '00000000-0000-4000-8000-000000000001',
                    property: 'DB_USER',
                    path: 'DB_USER',
                },
            ],
            maskedResolved: '****',
            hasResolvedValue: true,
            secretVersion: 1,
            previousVersion: null,
            hasPreviousValue: false,
            rotationPending: false,
            rotatedAt: null,
            scanFindings: [],
            valueRedacted: false,
        }
        expect(environmentVariableEntrySchema.safeParse(entry).success).toBe(
            true
        )
        expect(
            environmentVariableEntrySchema.safeParse({
                ...entry,
                resolutionStatus: 'unknown',
            }).success
        ).toBe(false)
    })
})

/**
 * A dynamic secret's literal `value` is unused — the template is the source —
 * so the editor sends `''`, the only state it can send. Refusing it made the
 * row unsaveable in both directions. A FIXED secret keeps the old boundary.
 */
describe('secret values on dynamic rows', () => {
    const template = '${project.API_TOKEN}'
    const bulk = (over: Record<string, unknown> = {}) => ({
        key: 'API_TOKEN',
        value: '',
        isSecret: true,
        ...over,
    })
    const create = (over: Record<string, unknown> = {}) => ({
        key: 'API_TOKEN',
        value: '',
        isSecret: true,
        ...over,
    })
    const update = (over: Record<string, unknown> = {}) => ({
        value: '',
        isSecret: true,
        ...over,
    })

    it('accepts an empty literal for a dynamic secret', () => {
        expect(
            environmentVariableInputSchema.safeParse(
                bulk({ isDynamic: true, template })
            ).success
        ).toBe(true)
        expect(
            environmentVariableCreateInputSchema.safeParse(
                create({ isDynamic: true, template })
            ).success
        ).toBe(true)
        expect(
            environmentVariableUpdateInputSchema.safeParse(
                update({ isDynamic: true, template })
            ).success
        ).toBe(true)
    })

    it('still refuses an empty literal for a fixed secret', () => {
        for (const parse of [
            environmentVariableInputSchema.safeParse(bulk()),
            environmentVariableCreateInputSchema.safeParse(create()),
            // A patch that does not mention `isDynamic` keeps the old rule;
            // the service owns the "current row is dynamic" case.
            environmentVariableUpdateInputSchema.safeParse(update()),
            environmentVariableUpdateInputSchema.safeParse(
                update({ isDynamic: false })
            ),
        ]) {
            expect(parse.success).toBe(false)
        }
    })

    it('still refuses the mask sentinel on fixed and dynamic rows', () => {
        for (const isDynamic of [false, true]) {
            const over = {
                value: MASKED_ENV_VALUE,
                isDynamic,
                ...(isDynamic ? { template } : {}),
            }
            for (const parse of [
                environmentVariableInputSchema.safeParse(bulk(over)),
                environmentVariableCreateInputSchema.safeParse(create(over)),
                environmentVariableUpdateInputSchema.safeParse(update(over)),
            ]) {
                expect(parse.success).toBe(false)
            }
        }
    })
})
