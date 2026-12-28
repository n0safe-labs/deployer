import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

import { afterEach, describe, expect, it } from "vitest"

import {
    CANONICAL_SHARED_SERVICE_CLIENT,
    checkSource,
    findServiceClientImportViolations,
    type RuleId,
} from "../check-service-client-imports"

const EXAMPLE = "apps/api/tier/runtime/src/example.ts"

const rules = (source: string, file = EXAMPLE): RuleId[] =>
    checkSource(file, source).map((violation) => violation.rule)

const roots: string[] = []

function fixture(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "service-client-imports-"))
    roots.push(root)
    for (const [path, body] of Object.entries(files)) {
        const file = join(root, path)
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(file, body)
    }
    return root
}

afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("check-service-client-imports", () => {
    it("passes clean production code and ignores comments that mention banned names", () => {
        const source = `
// import { createORPCClient } from '@orpc/client'
/* new OpenAPILink(contract, {}) */
import { ServiceClientRegistry } from '@deployer/shared/server'
export const uri = 'https://example.test'
export function use(registry: ServiceClientRegistry) {
    return registry.bindEffect('project' as never, {} as never)
}
`
        expect(checkSource(EXAMPLE, source)).toEqual([])
        expect(rules("export const x = 1\n")).toEqual([])
    })

    it("flags direct oRPC client imports/calls and RPCLink imports/construction", () => {
        expect(
            checkSource(EXAMPLE, "import { createORPCClient } from '@orpc/client'")
        ).toEqual([
            {
                file: EXAMPLE,
                rule: "direct-orpc-client",
                line: 1,
                match: "createORPCClient",
            },
        ])
        expect(rules("import { RPCLink } from '@orpc/client'")).toEqual([
            "direct-orpc-client",
        ])
        expect(rules("const link = new RPCLink({ url: 'x' })")).toEqual([
            "direct-orpc-client",
        ])
    })

    it("flags OpenAPILink imports and construction", () => {
        expect(
            rules("import { OpenAPILink } from '@orpc/openapi/fetch'")
        ).toEqual(["direct-openapi-link"])
        expect(rules("const link = new OpenAPILink(contract, {})")).toEqual([
            "direct-openapi-link",
        ])
    })

    it("flags createMeshClient imports and calls", () => {
        expect(rules("import { createMeshClient } from '@deployer/mesh-client'")).toEqual([
            "direct-mesh-client",
        ])
        expect(rules("const client = createMeshClient<Contract>(link)")).toEqual([
            "direct-mesh-client",
        ])
    })

    it("flags new ServiceClientRegistry outside the allowlist", () => {
        expect(rules("const registry = new ServiceClientRegistry({ timeoutMs: 1 })")).toEqual([
            "direct-service-client-registry",
        ])
        // Importing/typing the registry is the canonical seam and stays allowed.
        expect(
            rules(
                "import { ServiceClientRegistry } from '@deployer/shared/server'\nconst t: ServiceClientRegistry | null = null"
            )
        ).toEqual([])
    })

    it("allows exact allowlisted transport/timeout sites per rule only", () => {
        expect(
            checkSource(
                "apps/api/tier/bff/src/modules/backups/backups.module.ts",
                "const registry = new ServiceClientRegistry({ timeoutMs: 120_000 })"
            )
        ).toEqual([])
        expect(
            rules(
                "import { OpenAPILink } from '@orpc/openapi/fetch'",
                "apps/api/tier/bff/src/modules/backups/backups.module.ts"
            )
        ).toEqual(["direct-openapi-link"])
        expect(
            checkSource(
                CANONICAL_SHARED_SERVICE_CLIENT,
                "export const registry = new ServiceClientRegistry()"
            )
        ).toEqual([])
        // The canonical path is allowlisted per rule, not as a blanket exemption.
        expect(
            rules(
                "import { createORPCClient } from '@orpc/client'",
                CANONICAL_SHARED_SERVICE_CLIENT
            )
        ).toEqual(["direct-orpc-client"])
        // A path with the same suffix but not the exact allowlisted path still fails.
        expect(
            rules(
                "new ServiceClientRegistry()",
                "apps/api/tier/bff/src/modules/backups/other.module.ts"
            )
        ).toEqual(["direct-service-client-registry"])
    })

    it("flags every deleted legacy shape with zero allowed exceptions", () => {
        for (const symbol of [
            "ServiceClientShape",
            "effectClientFor",
            "systemActorEffectClientFor",
            "claimEffectClientFor",
            "effectClientForWithHeaders",
        ]) {
            expect(rules(`const value = clients.${symbol}`)).toEqual([
                "legacy-service-client-shape",
            ])
            expect(
                rules(`const value: ${symbol}<unknown> = null`, CANONICAL_SHARED_SERVICE_CLIENT)
            ).toEqual(["legacy-service-client-shape"])
        }
    })

    it("does not flag the replacement Effect bind APIs", () => {
        const source = `
const project = clients.bindEffect('project', projectServiceContract)
const system = clients.systemActorEffectFor('identity', identityContract, token)
export type LegacyFree = { readonly effect: typeof project; readonly system: typeof system }
`
        expect(rules(source)).toEqual([])
    })

    it("flags duplicate local client/registry classes and PackageRegistry extensions outside canonical file", () => {
        for (const declaration of [
            "export class ServiceClientRegistry {}",
            "export class ServiceClients {}",
            "export class ServiceClientModule {}",
            "export class MyRegistry extends PackageRegistry {}",
        ]) {
            expect(rules(declaration)).toEqual(["duplicate-service-client-class"])
        }
        expect(rules("export class ServiceClientsModule {}")).toEqual([])
        expect(
            rules(
                "export class ServiceClientRegistry {}",
                CANONICAL_SHARED_SERVICE_CLIENT
            )
        ).toEqual([])
    })

    it("walks only production .ts files under apps/api and ignores excluded paths", () => {
        const root = fixture({
            "apps/api/tier/runtime/src/clean.ts": "export const ok = 1",
            "apps/api/tier/runtime/src/bad.ts": "const link = new RPCLink({ url: 'x' })",
            "apps/api/tier/runtime/src/bad.spec.ts": "new RPCLink({})",
            "apps/api/tier/runtime/src/bad.test.ts": "new RPCLink({})",
            "apps/api/tier/runtime/src/bad.e2e-spec.ts": "new RPCLink({})",
            "apps/api/tier/runtime/src/readme.md": "new RPCLink({})",
            "apps/api/tier/runtime/e2e/helper.ts": "new RPCLink({})",
            "apps/api/tier/runtime/testing/helper.ts": "new RPCLink({})",
            "apps/api/tier/runtime/tests/helper.ts": "new RPCLink({})",
            "apps/api/tier/runtime/__tests__/helper.ts": "new RPCLink({})",
            "apps/api/e2e-harness/helper.ts": "new RPCLink({})",
            "apps/api/tier/runtime/src/node_modules/pkg/index.ts": "new RPCLink({})",
            "packages/service-client/src/bad.ts": "new RPCLink({})",
        })

        expect(findServiceClientImportViolations(root)).toEqual([
            {
                file: "apps/api/tier/runtime/src/bad.ts",
                rule: "direct-orpc-client",
                line: 1,
                match: "RPCLink",
            },
        ])
    })

    it("reports accurate line numbers and tolerates missing apps/api directories", () => {
        const root = fixture({
            "apps/api/tier/runtime/src/legacy.ts":
                "const a = clean()\n\nconst value = clients.effectClientFor\n",
        })
        expect(findServiceClientImportViolations(root)).toEqual([
            {
                file: "apps/api/tier/runtime/src/legacy.ts",
                rule: "legacy-service-client-shape",
                line: 3,
                match: "effectClientFor",
            },
        ])
        expect(findServiceClientImportViolations(fixture({}))).toEqual([])
    })
})
