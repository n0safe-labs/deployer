import { describe, expect, it } from 'vitest'

import { resolveSetupDatabaseUrl } from '../local-initialization/local-initialization.service'

/**
 * The setup flow must seed the database the app pool READS. These cases lock the
 * pair that used to drift: a deployment-managed URL (compose/operator profile)
 * has to beat `node_config`, because that row is written by another process and
 * a stale read silently provisioned a second Postgres.
 */
describe('resolveSetupDatabaseUrl', () => {
    const managedUrl =
        'postgresql://deployer:deployer@compose-global-db:5432/deployer'

    it('prefers the deployment-managed URL over the node_config candidate', () => {
        expect(
            resolveSetupDatabaseUrl({
                managedUrl,
                nodeConfig: {
                    setupState: 'not_started',
                    databaseUrl:
                        'postgresql://deployer:deployer@global-db:5432/deployer',
                    databaseProvisioning: 'external',
                },
            })
        ).toBe(managedUrl)
    })

    it('uses an externally-provided node_config URL when nothing is managed', () => {
        const url = 'postgresql://deployer:deployer@elsewhere:5432/deployer'
        expect(
            resolveSetupDatabaseUrl({
                managedUrl: '',
                nodeConfig: {
                    setupState: 'not_started',
                    databaseUrl: url,
                    databaseProvisioning: 'external',
                },
            })
        ).toBe(url)
    })

    it('uses an operator-supplied URL when nothing is managed', () => {
        const url = 'postgresql://u:p@operator-db:5432/deployer'
        expect(
            resolveSetupDatabaseUrl({
                explicitUrl: url,
                managedUrl: '',
                nodeConfig: null,
            })
        ).toBe(url)
    })

    it('REFUSES an operator URL the managed pool would ignore', () => {
        // The pool resolves the managed URL unconditionally when the flag is on, so
        // seeding the operator's database would report success and then reject the
        // sign-in against a database the admin was never written to.
        expect(() =>
            resolveSetupDatabaseUrl({
                explicitUrl:
                    'postgresql://deployer:deployer@operator:5432/deployer',
                managedUrl,
                nodeConfig: null,
            })
        ).toThrow(/manages its own database/)
    })

    it('ignores a configured node and a locally-provisioned candidate', () => {
        expect(
            resolveSetupDatabaseUrl({
                managedUrl: '',
                nodeConfig: {
                    setupState: 'setup_done',
                    databaseUrl: 'postgresql://deployer:deployer@x:5432/d',
                    databaseProvisioning: 'external',
                },
            })
        ).toBe('')
        expect(
            resolveSetupDatabaseUrl({
                managedUrl: '',
                nodeConfig: {
                    setupState: 'not_started',
                    databaseUrl: null,
                    databaseProvisioning: 'local',
                },
            })
        ).toBe('')
    })
})
