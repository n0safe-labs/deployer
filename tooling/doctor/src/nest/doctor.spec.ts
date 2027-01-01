import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
    analyzeRepository,
    parseNestRuntimeLog,
    runtimeFindings,
} from './doctor'

const temporary: string[] = []
function fixture(): string {
    const root = mkdtempSync(join(tmpdir(), 'nest-doctor-'))
    temporary.push(root)
    return root
}
function write(root: string, file: string, content: string): void {
    const path = join(root, file)
    mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
    writeFileSync(path, content)
}
afterEach(() => {
    for (const root of temporary.splice(0))
        rmSync(root, { recursive: true, force: true })
})

describe('Nest Doctor static analysis', () => {
    it('distinguishes a provider that is imported but not exported', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/demo/src/modules/foo/foo.module.ts',
            `
import { Injectable, Module } from '@nestjs/common'
@Injectable()
export class FooService {}
@Module({ providers: [FooService] })
export class FooModule {}
`
        )
        write(
            root,
            'apps/api/tier/demo/src/modules/bar/bar.module.ts',
            `
import { Injectable, Module } from '@nestjs/common'
import { FooModule, FooService } from '../foo/foo.module'
@Injectable()
export class NeedsFoo {
    constructor(private readonly foo: FooService) {}
}
@Module({ imports: [FooModule], providers: [NeedsFoo] })
export class BarModule {}
`
        )
        const result = analyzeRepository(root)
        expect(result.findings).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    rule: 'provider-not-exported',
                    severity: 'error',
                    message: expect.stringContaining(
                        'is provided by FooModule but is not exported'
                    ),
                }),
            ])
        )
    })

    it('accepts a provider exported by an imported module', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/demo/src/modules/foo/foo.module.ts',
            `
import { Injectable, Module } from '@nestjs/common'
@Injectable()
export class FooService {}
@Module({ providers: [FooService], exports: [FooService] })
export class FooModule {}
`
        )
        write(
            root,
            'apps/api/tier/demo/src/modules/bar/bar.module.ts',
            `
import { Injectable, Module } from '@nestjs/common'
import { FooModule, FooService } from '../foo/foo.module'
@Injectable()
export class NeedsFoo {
    constructor(private readonly foo: FooService) {}
}
@Module({ imports: [FooModule], providers: [NeedsFoo] })
export class BarModule {}
`
        )
        const result = analyzeRepository(root)
        expect(
            result.findings.filter(
                (f) =>
                    f.rule === 'provider-not-exported' ||
                    f.rule === 'missing-provider'
            )
        ).toEqual([])
    })

    it('resolves svc-prefixed application aliases with shared and package context', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/orchestrator/src/app.module.ts',
            `
import { Module } from '@nestjs/common'
@Module({})
export class OrchestratorModule {}
`
        )
        write(
            root,
            'apps/api/shared/src/core/shared.ts',
            'export const sharedValue = true\n'
        )
        write(
            root,
            'packages/example/src/index.ts',
            'export const packageValue = true\n'
        )

        const result = analyzeRepository(root, 'svc-orchestrator')
        expect(result.scannedFiles).toBe(3)
    })

    it('checks Effect Layer requires against the module visible-token set', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/demo/src/app.module.ts',
            `
import { Module } from '@nestjs/common'
class ProvidedService {}
class MissingService {}
const DemoLayer = {
    provides: [ProvidedService],
    requires: [MissingService],
    layer: {},
}
@Module({ providers: [DemoLayer] })
export class AppModule {}
`
        )
        const result = analyzeRepository(root)
        expect(result.findings).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    rule: 'effect-layer-requirement',
                    message: expect.stringContaining('requires MissingService'),
                }),
            ])
        )
    })

    it('detects an erased type-only constructor import', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/demo/src/foo.ts',
            `
export class FooService {}
`
        )
        write(
            root,
            'apps/api/tier/demo/src/app.module.ts',
            `
import { Module, Injectable } from '@nestjs/common'
import type { FooService } from './foo'
@Injectable()
class Consumer {
    constructor(foo: FooService) {}
}
@Module({ providers: [Consumer] })
export class AppModule {}
`
        )
        const result = analyzeRepository(root)
        expect(result.findings).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    rule: 'erased-injection-token',
                    severity: 'error',
                }),
            ])
        )
    })

    it('reports unregistered controllers and non-standard controller placement', () => {
        const root = fixture()
        write(
            root,
            'apps/api/tier/demo/src/modules/users/users.controller.ts',
            `
import { Controller } from '@nestjs/common'
@Controller('users')
export class UsersController {}
`
        )
        write(
            root,
            'apps/api/tier/demo/src/app.module.ts',
            `
import { Module } from '@nestjs/common'
@Module({})
export class AppModule {}
`
        )
        const result = analyzeRepository(root)
        expect(result.findings.map((f) => f.rule)).toEqual(
            expect.arrayContaining([
                'controller-not-registered',
                'controller-folder-placement',
            ])
        )
    })
})

describe('Nest runtime log parser', () => {
    it('extracts the missing token, consumer and Nest search path', () => {
        const parsed = parseNestRuntimeLog(`
[Nest] 395 LOG [InjectorLogger] Resolving dependency ServiceClients in the PlatformRoutesSource provider
[Nest] 395 LOG [InjectorLogger] Looking for ServiceClients in EffectContextModule
[Nest] 395 LOG [InjectorLogger] Looking for ServiceClients in EnvModule
[Nest] 395 LOG [InjectorLogger] Resolving dependency PlatformSecret in the PlatformRoutesSource provider
[Nest] 395 LOG [InjectorLogger] Found PlatformSecret in EffectContextModule
[Nest] 395 ERROR [ExceptionHandler] UnknownDependenciesException [Error]: Nest can't resolve dependencies of the PlatformRoutesSource (?, PlatformSecret). Please make sure that the argument ServiceClients at index [0] is available in the EffectContextModule module.
`)
        expect(parsed).toHaveLength(1)
        expect(parsed[0]).toMatchObject({
            provider: 'PlatformRoutesSource',
            token: 'ServiceClients',
            index: 0,
            module: 'EffectContextModule',
            lookedIn: ['EffectContextModule', 'EnvModule'],
        })
        expect(runtimeFindings(parsed)[0]).toMatchObject({
            id: 'NRT-001',
            severity: 'error',
            message: expect.stringContaining(
                'PlatformRoutesSource requires ServiceClients'
            ),
        })
    })
})
