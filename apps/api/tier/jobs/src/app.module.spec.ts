import { MODULE_METADATA } from '@nestjs/common/constants'
import { describe, expect, it } from 'vitest'

import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import {
    DEPENDENCIES,
    PreflightDependency,
    PreflightModule,
} from '@deployer/shared/server'

import { JobsServiceModule, PREFLIGHT_DEPENDENCIES } from './app.module'
import { JobsDomainModule } from './modules/jobs/jobs.module'
import { JobQueueMaintenanceService } from './modules/jobs/services/job-queue-maintenance.service'
import { JobQueueService } from './modules/jobs/services/job-queue.service'
import { JobQueueRepository } from './modules/jobs/repositories/job-queue.repository'

const metadata = (key: string, target: object): readonly unknown[] =>
    (Reflect.getMetadata(key, target) as readonly unknown[] | undefined) ?? []

const provides = (providers: readonly unknown[], token: unknown): boolean =>
    providers.some(
        (provider) =>
            typeof provider === 'object' &&
            provider !== null &&
            'provide' in provider &&
            (provider as { readonly provide?: unknown }).provide === token
    )

/** A class import or a dynamic module whose `module` is that class. */
const importsModule = (entry: unknown, module: unknown): boolean =>
    entry === module ||
    (typeof entry === 'object' &&
        entry !== null &&
        (entry as { readonly module?: unknown }).module === module)

describe('JobsServiceModule wiring', () => {
    it('imports JobsDomainModule once', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, JobsServiceModule)
        const domainImports = imports.filter((entry) =>
            importsModule(entry, JobsDomainModule)
        )
        expect(domainImports).toHaveLength(1)
    })

    it('imports the remote auth, role catalogue and node-secrets modules once', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, JobsServiceModule)
        for (const module of [
            ProjectionNodeSecretsModule,
            RoleCatalogueRemoteModule,
            RemoteAuthModule,
        ]) {
            const matches = imports.filter((entry) =>
                importsModule(entry, module)
            )
            expect(matches, String(module)).toHaveLength(1)
        }
    })
})

describe('svc-jobs dependency declaration', () => {
    it('gates on DEPENDENCIES.database and declares no Redis dependency', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, JobsServiceModule)
        expect(
            imports.some((entry) => importsModule(entry, PreflightModule))
        ).toBe(true)
        expect(PREFLIGHT_DEPENDENCIES).toEqual(DEPENDENCIES.database)
        expect(PREFLIGHT_DEPENDENCIES).not.toContain(PreflightDependency.Redis)
    })
})

describe('JobsDomainModule wiring', () => {
    it('provides the repository, service, maintenance service and its lifecycle token', () => {
        const providers = metadata(MODULE_METADATA.PROVIDERS, JobsDomainModule)
        expect(provides(providers, JobQueueRepository)).toBe(true)
        expect(provides(providers, JobQueueService)).toBe(true)
        expect(provides(providers, JobQueueMaintenanceService)).toBe(true)
        expect(
            provides(
                providers,
                Symbol.for('effect-lifecycle:jobs/JobQueueMaintenanceService')
            )
        ).toBe(true)
    })
})
