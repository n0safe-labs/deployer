import { MODULE_METADATA } from '@nestjs/common/constants'
import { describe, expect, it } from 'vitest'

import { EffectHostModule, EffectRuntimeModule } from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import {
    DEPENDENCIES,
    PreflightDependency,
    PreflightModule,
    ServiceHealthModule,
} from '@deployer/shared/server'

import { AgentServiceClientModule } from '@/clients/service-client.module'
import { AgentAuthzModule } from '@/modules/authz/agent-authz.module'
import { CapabilitiesModule } from '@/modules/capabilities/capabilities.module'
import { WorkflowsModule } from '@/modules/workflows/workflows.module'

import { AgentServiceModule, PREFLIGHT_DEPENDENCIES } from './app.module'

const metadata = (key: string, target: object): readonly unknown[] =>
    (Reflect.getMetadata(key, target) as readonly unknown[] | undefined) ?? []

/** A class import or a dynamic module whose `module` is that class. */
const importsModule = (entry: unknown, module: unknown): boolean =>
    entry === module ||
    (typeof entry === 'object' &&
        entry !== null &&
        (entry as { readonly module?: unknown }).module === module)

const countImports = (module: unknown): number =>
    metadata(MODULE_METADATA.IMPORTS, AgentServiceModule).filter((entry) =>
        importsModule(entry, module)
    ).length

describe('AgentServiceModule wiring', () => {
    it('imports every required module exactly once', () => {
        for (const module of [
            EnvModule,
            ProjectionNodeSecretsModule,
            RemoteAuthModule,
            RoleCatalogueRemoteModule,
            ServiceHealthModule,
            EffectHostModule,
            EffectRuntimeModule,
            AgentAuthzModule,
            AgentServiceClientModule,
            CapabilitiesModule,
            WorkflowsModule,
        ]) {
            expect(countImports(module), String(module)).toBe(1)
        }
    })

    it('does not register the same domain module twice', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, AgentServiceModule)
        const targets = imports.map((entry) => {
            if (
                typeof entry === 'object' &&
                entry !== null &&
                'module' in entry
            ) {
                const module = (entry as { readonly module?: unknown }).module
                return module ?? entry
            }
            return entry
        })
        expect(new Set(targets).size).toBe(targets.length)
    })

    it('gates on DEPENDENCIES.none and declares no database or Redis dependency', () => {
        const imports = metadata(MODULE_METADATA.IMPORTS, AgentServiceModule)
        const preflight = imports.filter((entry) =>
            importsModule(entry, PreflightModule)
        )
        expect(preflight).toHaveLength(1)
        expect(PREFLIGHT_DEPENDENCIES).toEqual(DEPENDENCIES.none)
        expect(PREFLIGHT_DEPENDENCIES).not.toContain(PreflightDependency.Redis)
    })

    it('keeps the root module imports-only', () => {
        expect(metadata(MODULE_METADATA.PROVIDERS, AgentServiceModule)).toEqual(
            []
        )
        expect(
            metadata(MODULE_METADATA.CONTROLLERS, AgentServiceModule)
        ).toEqual([])
    })
})
