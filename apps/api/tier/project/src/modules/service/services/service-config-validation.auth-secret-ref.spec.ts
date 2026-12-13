import { describe, expect, it } from 'vitest'

import { providerConfigIssues } from './service-config-validation/service-config-validation'

/**
 * PROJ-023 — a source-auth reference that cannot resolve is refused at write time.
 *
 * The wizard offered Vault/AWS/GCP/Azure as disabled options and the stored string
 * was read by nothing: the clone always used the platform's provider credential.
 * Until a provider store exists, only the two values the deploy path implements are
 * accepted, so the field cannot pretend to be a credential boundary it is not.
 */
describe('source auth secret refs (PROJ-023)', () => {
    const githubConfig = (authSecretRef: string) => ({
        sourceUrl: 'https://github.com/acme/app.git',
        branch: 'main',
        rootPath: '/',
        buildContext: '/',
        autoSyncEnabled: true,
        webhookEnabled: false,
        authSecretRef,
    })

    it('accepts the two references the deploy path resolves', () => {
        expect(
            providerConfigIssues('github', githubConfig('default'))
        ).toBeNull()
        expect(providerConfigIssues('github', githubConfig('none'))).toBeNull()
    })

    it('refuses every provider store option that nothing resolves', () => {
        for (const ref of [
            'vault',
            'aws-secrets-manager',
            'gcp-secret-manager',
            'azure-key-vault',
        ]) {
            const issue = providerConfigIssues('github', githubConfig(ref))
            expect(issue?.field).toBe('providerConfig')
            expect(issue?.issues.join(' ')).toContain(
                `authSecretRef: '${ref}' is not a supported secret source`
            )
        }
    })

    it('still reports the schema error first when the config shape is wrong', () => {
        const issue = providerConfigIssues('github', { authSecretRef: 'vault' })
        expect(issue?.issues.join(' ')).toContain('sourceUrl')
    })

    it('leaves a null/absent config alone (not configured yet)', () => {
        expect(providerConfigIssues('github', null)).toBeNull()
        expect(providerConfigIssues('github', undefined)).toBeNull()
    })
})
