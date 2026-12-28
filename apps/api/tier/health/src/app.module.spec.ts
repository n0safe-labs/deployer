import { readFileSync } from 'node:fs'

import { MODULE_METADATA } from '@nestjs/common/constants'
import { describe, expect, it } from 'vitest'

import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import { HealthModule } from '@deployer/shared/server/health/health.module'
import {
    DEPENDENCIES,
    PreflightDependency,
    PreflightModule,
} from '@deployer/shared/server'

import { HealthServiceModule, PREFLIGHT_DEPENDENCIES } from './app.module'
import {
    HEALTH_INDICATORS,
    HealthDomainModule,
} from './modules/health/health.module'
import { ServiceHealthProbeModule } from './modules/service-health-probe/service-health-probe.module'
import { ServiceHealthScheduler } from './modules/service-health-probe/services/service-health-scheduler/service-health-scheduler'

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

/**
 * Metadata only: this proves the probe runner and health registry are WIRED
 * without booting a database. A root module that silently drops the probe
 * module would otherwise compile and serve — with no sweeps and no transition
 * alerts; a second direct `HealthModule.forRoot` would initialize the registry
 * twice and duplicate its routes/up transitions.
 */
describe('HealthServiceModule wiring', () => {
    it('imports the probe runner', () => {
        expect(
            metadata(MODULE_METADATA.IMPORTS, HealthServiceModule)
        ).toContain(ServiceHealthProbeModule)
    })

    it('ServiceHealthProbeModule provides no in-process scheduler', () => {
        const providers = metadata(
            MODULE_METADATA.PROVIDERS,
            ServiceHealthProbeModule
        )
        expect(provides(providers, ServiceHealthScheduler)).toBe(false)
    })

    it('imports HealthDomainModule once and does not register HealthModule directly', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, HealthServiceModule)
        const domainImports = imports.filter((entry) =>
            importsModule(entry, HealthDomainModule)
        )
        expect(domainImports).toHaveLength(1)
        expect(
            imports.some((entry) => importsModule(entry, HealthModule))
        ).toBe(false)
    })

    it('HealthDomainModule owns the single HealthModule registration', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, HealthDomainModule)
        expect(
            imports.filter((entry) => importsModule(entry, HealthModule))
        ).toHaveLength(1)
    })

    it('imports remote auth, remote role catalogue and projection secrets once', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, HealthServiceModule)
        for (const module of [
            ProjectionNodeSecretsModule,
            RoleCatalogueRemoteModule,
            RemoteAuthModule,
        ]) {
            expect(
                imports.filter((entry) => importsModule(entry, module)),
                String(module)
            ).toHaveLength(1)
        }
    })

    it('does not import the local DB-backed auth or role catalogue modules', () => {
        const source = readFileSync(
            new URL('./app.module.ts', import.meta.url),
            'utf8'
        )
        expect(source).not.toContain('core/authz/role-catalogue.module')
        expect(source).not.toContain('core/modules/auth/auth.module')
    })
})

describe('svc-health dependency declaration', () => {
    it('gates on DEPENDENCIES.database and declares no Redis dependency', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, HealthServiceModule)
        expect(
            imports.some((entry) => importsModule(entry, PreflightModule))
        ).toBe(true)
        expect(PREFLIGHT_DEPENDENCIES).toEqual(DEPENDENCIES.database)
        expect(PREFLIGHT_DEPENDENCIES).not.toContain(PreflightDependency.Redis)
    })

    it('streams the database-only indicator set (no redis indicator)', () => {
        expect(HEALTH_INDICATORS).toBe('database')
        expect(HEALTH_INDICATORS).not.toBe('redis')
    })
})
