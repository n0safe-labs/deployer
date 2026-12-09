import { describe, expect, it } from 'vitest'

import {
    buildImportPreview,
    detectedSource,
    errorMessage,
    importOptions,
} from './import-model'

describe('import screen model', () => {
    it('builds a file-first preview with a deterministic plan hash', () => {
        const options = importOptions({
            projectName: '',
            groupName: '',
            repository: 'https://github.com/acme/store',
        })
        const preview = buildImportPreview(
            'heroku',
            JSON.stringify({
                name: 'store',
                formation: { web: { quantity: 1, size: 'standard-1x' } },
                env: { API_TOKEN: { value: 'should-not-leak' } },
            }),
            options,
            ''
        )
        expect(preview.source).toBe('heroku')
        expect(preview.applyPlan.planHash).toMatch(/^fnv1a64-/)
        expect(preview.yaml).not.toContain('should-not-leak')
        expect(preview.needsValue.map((entry) => entry.key)).toContain(
            'API_TOKEN'
        )
        expect(preview.applyPlan.cutover.statement).toContain(
            'old provider stays live'
        )
        expect(preview.applyPlan.rollback.strategy).toBe('manual-cleanup')
    })

    it('detects the provider from a filename and content', () => {
        expect(detectedSource('render.yaml', 'services: []')).toBe('render')
        expect(detectedSource('fly.toml', 'app = "x"')).toBe('fly')
        expect(detectedSource('unknown.yaml', 'name: x')).toBeNull()
    })

    it('formats importer issues with their path', () => {
        try {
            buildImportPreview('heroku', 'not json', {}, '')
            throw new Error('expected the preview to fail')
        } catch (error: unknown) {
            expect(errorMessage(error)).toContain('$')
        }
    })
})
