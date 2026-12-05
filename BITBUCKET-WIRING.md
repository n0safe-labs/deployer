# Bitbucket Cloud provider — wiring status

**Backend wiring is complete** (commits `0ead493a4` and `09a005496`): raw-body
signature capture, fleet/runtime registries, contracts, builder/request
resolution, configuration vocabulary, triggers, migrations and the seven BFF
account/browse handlers are applied and tested.

**Remaining:** the dashboard account card/form and source-picker
workspace/repository/branch/tag wiring. The dashboard source-editor and
integrations pages are active user WIP and were deliberately not edited.

The steps below are kept as the implementation reference.

## 1. Keep the raw body for `X-Hub-Signature`

`apps/api/shared/src/core/modules/auth/middlewares/middlewares.ts`, in the
`express.json({ verify })` callback:

```ts
verify: (req, _res, buf) => {
    if (
        req.headers['x-hub-signature-256'] !== undefined ||
        req.headers['x-hub-signature'] !== undefined
    ) {
        ;(req as express.Request & { rawBody?: Buffer }).rawBody = buf
    }
},
```

Without this, the Bitbucket guard correctly fails closed: it never hashes a
re-serialized JSON body.

## 2. Carry a Basic-auth username on a git credential

The Gitea change already added this to
`apps/api/shared/src/core/modules/git/git/services/git-credential.ts`; verify it
is present after both providers land:

```ts
export type GitCredential =
    | { readonly kind: 'token'; readonly token: string; readonly username?: string }
    | { readonly kind: 'sshKey'; readonly privateKeyPath: string }

function basicAuthValue(token: string, username = 'x-access-token'): string {
    return `AUTHORIZATION: basic ${Buffer.from(`${username}:${token}`).toString('base64')}`
}

// in gitCredentialEnv:
GIT_CONFIG_VALUE_0: basicAuthValue(credential.token, credential.username),
```

Bitbucket app passwords need the real Bitbucket username; access tokens need
`x-token-auth`. The runtime provider already returns
`{ kind: 'token', token, username }` (`BitbucketGitCredential`). GitHub keeps
the default `x-access-token`, so its behaviour is unchanged.

## 3. Register the fleet contract

`packages/contracts/fleet/modules/providers/code/index.ts`:

```ts
import { bitbucketCodeProviderContract } from './bitbucket'

export const codeProvidersContract = oc.router({
    github: githubCodeProviderContract,
    gitlab: gitlabCodeProviderContract,
    gitea: giteaCodeProviderContract,
    bitbucket: bitbucketCodeProviderContract,
})

export { bitbucketCodeProviderContract } from './bitbucket'
export * from './bitbucket'
```

The file lives in `packages/contracts/fleet/modules/providers/code/bitbucket/`.

## 4. Register the fleet controllers and services

`apps/api/tier/fleet/src/modules/providers/providers.module.ts`:

```ts
import {
    BITBUCKET_CONTROLLERS,
    BITBUCKET_PROVIDERS,
} from './code/bitbucket/bitbucket.wiring'

// controllers: [ ...existing, ...BITBUCKET_CONTROLLERS ]
// providers:   [ ...existing, ...BITBUCKET_PROVIDERS ]
```

`BITBUCKET_PROVIDERS` contains `BitbucketAppsStore`, `BitbucketApi`,
`BitbucketPreviewReporter`, `BitbucketSourceProviderService` and
`BitbucketWebhookDispatchService`. They read the parent module's `FleetDb`,
`PublicAccessPoint`, `DomainRouting`, `PreviewNaming`, `PreviewCleanupPolicy`,
`DeploymentTriggerGateway` and `PreviewProvisioningService`, so they must stay
in this module (not a nested module).

`apps/api/tier/fleet/src/modules/providers/code/shared/code-provider-registry.service.ts`:

```ts
import { BitbucketSourceProviderService } from '../bitbucket/services/bitbucket-source-provider.service'

type RegisteredProviders = {
    // …
    readonly bitbucket: BitbucketSourceProviderServiceShape
}

// add BitbucketSourceProviderService to the ProviderRequirements union
// listProviderTypes(): [..., 'bitbucket', ...]
case 'bitbucket':
    return yield* (yield* BitbucketSourceProviderService).resolveSourceCheckout(input)
```

## 5. Register the runtime provider and trigger source

`apps/api/tier/runtime/src/modules/providers/code/shared/code-provider.interface.ts`:
add `BitbucketCredentials` to `CodeProviderRequirements`.

`apps/api/tier/runtime/src/modules/providers/code/shared/code-provider-registry.service.ts`:

```ts
import { BitbucketSourceProvider } from '../bitbucket/services/bitbucket-source-provider.service'

const REGISTERED_PROVIDERS = [
    // …
    { sourceType: 'bitbucket', provider: BitbucketSourceProvider },
]

// add BitbucketSourceProvider to CodeProviderRegistryRequirements
```

`apps/api/tier/runtime/src/modules/providers/providers.module.ts`:

```ts
import { BITBUCKET_PROVIDERS } from './code/bitbucket/bitbucket.wiring'

// providers: [ ...existing, ...BITBUCKET_PROVIDERS ]
// exports:   [ ...existing, BitbucketCredentials ]  // the builder reads it
```

`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`:

```ts
import { BitbucketPushTriggerSource } from './triggers/bitbucket-push-trigger.source'

new BitbucketPushTriggerSource(),
```

## 6. Accept `bitbucket` in the shared runtime contracts

`packages/contracts/runtime/modules/deployment/crud.ts` — add the source arm and
to the discriminated union:

```ts
export const bitbucketTriggerSourceSchema = z
    .object({
        sourceType: z.literal('bitbucket'),
        repositoryUrl: z.string().min(1),
        branch: z.string().min(1).optional(),
        commitSha: z.string().min(1).optional(),
        pullRequestId: z.number().int().positive().optional(),
    })
    .strict()

export const deploymentTriggerSourceSchema = z.discriminatedUnion(
    'sourceType',
    [
        githubTriggerSourceSchema,
        gitlabTriggerSourceSchema,
        giteaTriggerSourceSchema, // Gitea's arm
        bitbucketTriggerSourceSchema,
        uploadTriggerSourceSchema,
        customTriggerSourceSchema,
    ]
)
```

`packages/contracts/entities/src/entities/deployment/source-checkout.schema.ts`:

```ts
import { bitbucketSourceCheckoutContextSchema } from './bitbucket-source-checkout.schema'
// or inline the same object:
// z.object({ provider: z.literal('bitbucket'), repositoryUrl, branch, commitSha?, pullRequestId? })

export const deploymentSourceCheckoutContextSchema = z.discriminatedUnion(
    'provider',
    [
        githubSourceCheckoutContextSchema,
        gitlabSourceCheckoutContextSchema,
        giteaSourceCheckoutContextSchema,
        bitbucketSourceCheckoutContextSchema,
        uploadSourceCheckoutContextSchema,
        customSourceCheckoutContextSchema,
    ]
)
```

The runtime provider already parses with the same shape in
`bitbucket/schemas/bitbucket-source-checkout.schema.ts`; move or re-export that
schema from entities when wiring so there is one SSOT.

`packages/contracts/entities/src/entities/deployment/kinds.schema.ts` — add
`'bitbucket'` to `DEPLOYMENT_PROVIDER_KINDS`.

## 7. Teach the builder and request resolution

`apps/api/tier/runtime/src/modules/deployment/builders/deployment-artifact-builder.service.ts`:

```ts
import { BitbucketCredentials } from '../../providers/code/bitbucket/services/bitbucket-credentials.service'

if (
    sourceCheckout?.provider === 'github' ||
    sourceCheckout?.provider === 'gitlab' ||
    sourceCheckout?.provider === 'gitea' ||
    sourceCheckout?.provider === 'bitbucket'
) {
    const credential =
        sourceCheckout.provider === 'bitbucket'
            ? yield* (yield* BitbucketCredentials).forRepository(
                  sourceCheckout.repositoryUrl
              )
            : // existing github/gitlab/gitea branches
    // …
}

// refOf(): include `checkout.provider === 'bitbucket'`
// resolveProviderKind(): return 'bitbucket' for `provider === 'bitbucket'`
// error text: "Supported providers: github, gitlab, gitea, bitbucket, upload"
```

`apps/api/tier/runtime/src/modules/deployment/services/deployment-request-resolution.ts`
— add a `providerId === 'bitbucket'` branch mirroring the GitLab/Gitea blocks,
returning `sourceType: 'bitbucket'` with `branch`/`commitSha`/`pullRequestId`.

`apps/api/tier/runtime/src/modules/deployment/services/deployment.service.ts`
— include `settings.source.sourceType === 'bitbucket'` wherever the trigger
policy reads the branch (the GitHub/GitLab condition around line 1494).

## 8. Configuration vocabulary

Add `bitbucket` beside `gitlab`/`gitea` in:

- `apps/api/shared/src/core/modules/configuration/schemas/runtime-configuration.schema.ts`
  (`configurationSourceProviderSchema`, `configurationProviderTypeSchema`);
- `apps/api/shared/src/core/modules/configuration/services/configuration-resolver.service.ts`
  (`resolveProviderFromSource`);
- `apps/api/shared/src/core/modules/configuration/services/runtime-configuration-accessor.service.ts`
  (`sourceProvider` mapping).

`packages/contracts/entities/src/entities/service/provider-config.schema.ts`
already contains `bitbucketProviderConfigSchema` (aliased to the shared
repository-backed shape), so no change is needed there.

## 9. BFF and dashboard

The BFF owns screens; wire the new contract the same way as GitLab/Gitea:

- `packages/contracts/bff/index.ts`: add the Bitbucket procedures to the
  provider/integration contract and the composed router;
- `apps/api/tier/bff/src/bff.module.ts`: delegate
  `providers.code.bitbucket.*` to `fleet`;
- `packages/contracts/bff/modules/integrations.ts`: expose the account CRUD,
  browse calls, status fields and `/webhooks/bitbucket` in the integrations
  screen contract;
- the dashboard source-editor/integrations pages: add the Bitbucket card (account
  form: name, workspace, username, auth type, secret; status badge) and the
  source picker’s workspace/repository/branch/tag lists.

The provider endpoints are public under the fleet service as
`POST /webhooks/bitbucket`, `GET/POST /bitbucket/apps`,
`PATCH/DELETE /bitbucket/apps/:id`, `GET /bitbucket/workspaces`,
`GET /bitbucket/repos`, `GET /bitbucket/repos/:workspace/:repo/branches` and
`.../tags`, exactly matching the new contracts.

## 10. Database

Apply the new migration on a fresh or existing global database:

```bash
bun --cwd packages/nest/schema run db:global:generate   # only if regenerating; the SQL is checked in
```

The migration directory is
`packages/nest/schema/migrations/global/20261205160000_0078_bitbucket_provider/`.
The runtime migrator reads every directory under `migrations/global`; there is
no journal entry to edit.

## 11. Build and validate

```bash
cd packages/contracts/fleet && bun run build:types
cd packages/nest/schema && bun run build:types

cd apps/api/tier/fleet && bun check --no-script
cd apps/api/tier/runtime && bun check --no-script
```

Then run the targeted specs listed in `docs/architecture/38-bitbucket-provider.md`.
