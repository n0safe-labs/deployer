# 23a — Extension examples: five first-party manifests, worked end to end

> **Status:** worked examples for Phase 1 of [23](./23-plugin-platform.md). Each manifest is a
> bundled catalog entry (`packages/extensions/catalog/*.json`), signed by the first-party release
> key and seeded into `extension_versions` by fleet at boot.
> **Answers:** what a real manifest contains, which `SettingSpec` fields it may declare, which
> permissions the installer must hold, what validation refuses, what a disabled or degraded install
> looks like, which registry each contribution plugs into, and the acceptance test that proves it.
> **Read first:** [23](./23-plugin-platform.md) §3 (manifest), §4 (runtime model), §6 (seams);
> [20](./20-service-settings-model.md) §20.3 (`SettingSpec`, `SettingControl`, `RowsControl`);
> [22](./22-network-middleware.md) §3 (`MiddlewareKind`, `MiddlewareKindRegistry`).

The five examples cover five Phase 1 contribution classes, each of which previously required a core
edit or a hardcoded array:

| Example | Kind | Runtime class | Placement | Replaces |
|---|---|---|---|---|
| `deployer.ntfy` | notification channel | `webhook` | mesh-wide | the hardcoded `ChannelAdapter` + `ChannelKind` member this avoids |
| `deployer.buildpacks` | builder | `in-process` | node-local | one entry in `BUILDER_STRATEGIES` |
| `deployer.security-headers` | middleware kind | `in-process` | node-local | a case in the middleware builder |
| `deployer.ghcr-pull` | provider (`registry`) | `in-process` | node-local | a manual `registries` row and a second credential path |
| `deployer.canary-panel` | dashboard panel + CLI command | `declarative` | mesh-wide | a static dashboard route + commander command |

The registries these examples plug into, and where they live today:

| Registry / seam | Current file | Used by |
|---|---|---|
| `BuilderRegistry` | `apps/api/tier/runtime/src/modules/deployment/builders/builder-registry/builder-registry.service.ts` | `deployer.buildpacks` |
| `RuntimeRunnerRegistry` | `apps/api/tier/runtime/src/modules/runners/runtime-runner-registry.service.ts` | not in these five; the same `extensionRunners(resolved)` shape in 23 §6.2 applies |
| `DeployLifecycleHook` | target `apps/api/tier/runtime/src/modules/deployment/hooks/deploy-lifecycle-hook.interface.ts` (23 §6.3); the pipeline it brackets is `apps/api/tier/runtime/src/modules/deployment/queue/deployment-queue/deployment-queue.worker.service.ts` (`executeJob`) and `apps/api/tier/runtime/src/modules/deployment/services/deployment/deployment.service.ts` (`completeQueueJob`) | not in these five; hooks are the next first-party example class |
| `ChannelAdapterRegistry` | `apps/api/shared/src/core/modules/notifications/channels/registry.ts` | `deployer.ntfy` |
| `MiddlewareKindRegistry` | target `apps/api/tier/fleet/src/modules/ingress/kinds/registry.ts` (doc 22 §3); the current low-level seam is `apps/api/shared/src/core/modules/traefik/config-builder/builders/middleware-builder.ts` | `deployer.securityHeaders` |
| `RegistryCredentials` | `apps/api/tier/runtime/src/modules/runners/registry-credentials.service.ts` | `deployer.ghcrPull` |

---

## 0. The envelope every example shares

A bundle in the catalog is not the bare manifest. It is `SignedManifest`
(`packages/extensions/src/signature.ts`, specified in 23 §3.2):

```ts
type SignedManifest = {
    readonly manifest: ExtensionManifest
    /** sha256 of canonicalJson(manifest), hex. */
    readonly digest: string
    readonly signature: {
        readonly alg: 'ed25519'
        readonly keyId: string          // resolved against extension_publishers.key_ids
        readonly value: string
    }
    /** Phase 2 worker bundles only. */
    readonly bundle?: { readonly digest: string; readonly bytes: number }
}
```

The JSON blocks below are the value of `manifest`. They are the exact `extensionManifestV1` output:
unknown keys are not comments, they are schema errors. `manifestVersion` is always `1`,
`engines.protocol` is always `1` in Phase 1, and `publisher.id` is always `deployer` — a manifest
whose publisher is anything else is refused with `ExtensionRefused{reason:'third-party-not-allowed'}`
before any contribution is read.

```ts
import { extensionManifestSchema } from '@deployer/extensions'

// packages/extensions/catalog/<id>.json is a SignedManifest; the schema validates the manifest half.
const manifest = extensionManifestSchema.parse(catalogJson.manifest)
type Manifest = typeof manifest // z.output<typeof extensionManifestSchema>
```

**Naming.** The brief writes `deployer.securityHeaders`, `deployer.ghcrPull` and
`deployer.canaryPanel`. `EXTENSION_ID` in 23 §3.1 permits only lowercase segments, so the canonical
manifest ids are `deployer.security-headers`, `deployer.ghcr-pull` and `deployer.canary-panel`.
The headings keep the brief's spelling; every JSON block uses the canonical id. Contribution ids
obey the same lowercase grammar (`headers`, `ghcr`, `canary`); code symbols may stay camelCase
(`securityHeadersKind`).

### 0.1 The config subset, once

`config.fields` and every contribution's `fields` are a **subset** of doc 20's `SettingSpec`. The
subset keeps `key`, `section`, `label`, `hint`, `control`, `default`, `checks`, `options`, `order`
and `variants`. It removes:

| Removed member | Why an extension cannot declare it |
|---|---|
| `binding` | an extension never writes a service setting; the platform decides where a value goes |
| `defaultFrom` | computed defaults read the tree, which an extension cannot see |
| `appliesTo`, `appliesWhen`, `requires`, `requiresReason` | those predicates read group/service context; extension config is one flat form |
| `supports` | the profile comes from the service, not from an extension |
| `mode` | extension config is always `override` |
| `secret` | derived from `access.secrets`; a field cannot claim secrecy the runtime will not honour |

`section` still uses `settingSectionIdSchema` (`packages/contracts/project/modules/group/settings-schema.ts`)
because the form is rendered by the existing `ValueControl`
(`apps/dashboard/src/domains/tree/components/settings/value-control.tsx`). An extension cannot add a
section. Pick the closest existing one; the extension detail page groups by it.

### 0.2 The install gate, once

Every example follows the same sequence:

```
POST /extensions/installs
  ├─ verify manifest schema, digest, signature, publisher, compat (23 §5.3)
  ├─ every access.permissions entry satisfies isPermission()
  ├─ the CALLER holds settings:manage AND every access.permissions entry
  ├─ config parses against config.fields; secrets keys == access.secrets
  ├─ egress hosts in config are covered by access.egress
  └─ write extension_installs (state installed) + extension_config_secrets

POST /extensions/installs/{id}/enabled
  ├─ resolve contributions; refuse collisions unless core wins (23 §6.7)
  ├─ write enabled
  ├─ wait for convergence (bounded; 23 §4.2)
  └─ flip the in-process registry only after every required node reports the pinned version
```

`settings:manage` is the install gate because installing an extension changes platform settings.
It is not part of the extension's own vocabulary: `access.permissions` is copied verbatim from
`@deployer/auth/authz` (`packages/auth/src/authz/definition.ts` → `PERMISSIONS`), and the installer
must hold all of it. The extension never inherits any of it at runtime (23 §5.1).

`access.egress` is enforced for `webhook` and `worker`. For `in-process` it is a declaration and an
install-time check only: 23 §4.1 says in-process is not a sandbox, and pretending otherwise in the
manifest would be the dishonest part.

Four refusal reasons used below are not in 23 §5.3's table: `egress-not-declared`,
`egress-too-wide`, `in-use` and `unknown-procedure`. They are fail-closed extensions of the same
rule (undeclared or unknown → refuse), not new permissions or manifest fields.

---

## 1. `deployer.ntfy` — a notification channel

### 1.1 Manifest

```json
{
  "manifestVersion": 1,
  "id": "deployer.ntfy",
  "name": "ntfy notifications",
  "version": "1.0.0",
  "publisher": {
    "id": "deployer",
    "displayName": "Deployer",
    "homepage": "https://deployer.dev"
  },
  "description": "Deliver platform notifications to an ntfy topic.",
  "license": "Apache-2.0",
  "engines": {
    "platform": "^1.4.0",
    "protocol": 1
  },
  "kinds": ["notification-channel"],
  "runs": {
    "class": "webhook",
    "endpoint": "https://ntfy.sh",
    "signingKeyId": "deployer-first-party"
  },
  "access": {
    "permissions": ["settings:manage"],
    "scopes": ["platform", "project"],
    "egress": ["ntfy.sh", "ntfy.example.com", "*.ntfy.example.com"],
    "secrets": ["serverUrl", "token"]
  },
  "config": {
    "version": 1,
    "fields": [
      {
        "key": "serverUrl",
        "section": "operations",
        "label": "Server URL",
        "hint": "The ntfy server origin. Self-hosted servers must be declared by the publisher in access.egress.",
        "control": {
          "type": "text",
          "format": "url-pattern",
          "placeholder": "https://ntfy.example.com"
        },
        "checks": [
          {
            "code": "check_failed",
            "message": "A server URL is required.",
            "when": { "op": "falsy", "key": "serverUrl" }
          }
        ]
      },
      {
        "key": "token",
        "section": "operations",
        "label": "Access token",
        "hint": "Write-only. Sealed in extension_config_secrets and never returned by a read.",
        "control": {
          "type": "text",
          "format": "label",
          "maxLength": 512
        },
        "checks": [
          {
            "code": "check_failed",
            "message": "A token is required.",
            "when": { "op": "falsy", "key": "token" }
          }
        ]
      }
    ]
  },
  "contributions": {
    "notificationChannels": [
      {
        "id": "ntfy",
        "label": "ntfy",
        "description": "Post notifications to an ntfy topic.",
        "scopes": ["platform", "project"],
        "fields": [
          {
            "key": "topic",
            "section": "operations",
            "label": "Topic",
            "hint": "The ntfy topic name.",
            "control": {
              "type": "text",
              "format": "slug",
              "maxLength": 64
            },
            "checks": [
              {
                "code": "check_failed",
                "message": "A topic is required.",
                "when": { "op": "unset", "key": "topic" }
              }
            ]
          }
        ]
      }
    ]
  }
}
```

`serverUrl` and `token` are in `access.secrets`, so the form renders them write-only, the values go
to `extension_config_secrets` (not `config jsonb`), and no read procedure returns them. `topic` is
per channel, not per install, because one install may serve a platform channel and several project
channels.

### 1.2 What the contribution is, and the hardcoded thing it replaces

Today adding ntfy means editing three closed places: `ChannelKind` in
`apps/api/shared/src/core/modules/notifications/types.ts`, the pg enum on
`notification_channels.kind` in `packages/schema/src/global/platform/notifications.ts`, and a
new adapter in `.../channels/adapters/adapters.ts` exported from `builtInChannelAdapters`. With the
manifest, the kind is a contribution; the three edits disappear.

```ts
// before: one new member per closed vocabulary, plus an adapter
export type ChannelKind = 'slack' | 'discord' | 'webhook' | 'push' | 'deployer.ntfy'
// adapters.ts: export const ntfyAdapter: ChannelAdapter = { kind: 'deployer.ntfy', send: … }
// notifications.ts: kind: text('kind', { enum: ['slack', 'discord', 'webhook', 'push', 'deployer.ntfy'] })

// after: no core edit; the manifest contribution is the kind, and the generic
// webhook adapter does the delivery.
```

Phase 1 still adds `deployer.ntfy` to the `notification_channels.kind` pg enum in the same commit,
because the kind ships with the image (23 §6.8). Phase 2 replaces the enum with `text` + a CHECK and
the manifest contribution is the only declaration.

There is no extension code. The channel is `runs.class: webhook`: the platform's delivery worker
does the POST. The generic piece is one `extensionWebhookChannelAdapter` registered for every
enabled `webhook`-class channel kind; it:

1. reads the channel row's `target` (an `encryptedText` URL, decrypted only at send time);
2. reads the channel's sealed credential (today the `signing_secret` column; the channel migration
   that widens `kind` adds an explicit auth secret) and adds `Authorization: Bearer …` when the kind
   declares an auth secret;
3. signs the body exactly as `webhookAdapter` already does — HMAC-SHA256 over
   `<timestamp>.<body>`, header `x-deployer-signature`
   (`signWebhookPayload` in `.../channels/adapters/adapters.ts`);
4. calls `postJson` (`.../channels/http.ts`), which refuses redirects.

The target is composed once, when the channel is created, and stored sealed:

```
target = <install serverUrl>/<channel topic>
```

The channel kind stored on the row is the extension id, `deployer.ntfy`; the contribution id `ntfy`
is local to the manifest, so two extensions cannot collide on a channel kind. The adapter registry
is keyed by that string, which is why a missing kind is a named delivery failure.

For a `notification-channel` contribution the effective receiver is the channel's composed target.
`runs.endpoint` is the manifest's declared default origin; both it and every configured origin must
be covered by `access.egress`, and both pass `ssrf.ts` before the first POST. A self-hosted server
is therefore a publisher decision (extend the manifest's egress) plus an operator value inside that
list, never an arbitrary URL.

The token is part of the sealed channel credential, never part of the desired-state payload, the
extension config read model, or the log line. The extension declares the fields; the composition is
one core rule in the channel create path, not per-extension code.

### 1.3 Config validation

The install/config write is the settings write path from doc 20, so failures are
`SettingsInvalidData` (`settings_invalid`) with the same issue codes:

```json
{
  "code": "settings_invalid",
  "etag": "8f2c…",
  "issues": [
    {
      "path": "serverUrl",
      "key": "serverUrl",
      "code": "check_failed",
      "message": "A server URL is required.",
      "condition": { "op": "falsy", "key": "serverUrl" }
    },
    {
      "path": "topic",
      "key": "topic",
      "code": "check_failed",
      "message": "A topic is required.",
      "condition": { "op": "unset", "key": "topic" }
    }
  ]
}
```

Additional refusals, before the install row is written:

| Condition | Refusal |
|---|---|
| `serverUrl` host is not covered by `access.egress` | `ExtensionRefused{reason:'egress-not-declared'}` |
| `serverUrl` is not `https://` | `settings_invalid` (`check_failed`) |
| a secret value is sent in `config` instead of `secrets` | `settings_invalid` (`secret_literal`) |
| a `config` key not in `config.fields` | `settings_invalid` (`unknown_key`) |
| `access.permissions` contains a string that is not a permission | `ExtensionRefused{reason:'unknown-permission'}` |
| the caller does not hold `settings:manage` | the existing `Authz` denial, not a settings error |

The egress check is deliberately at save time, not first POST. A channel that points at an
undeclared host must never be stored; discovering it on the first incident is the failure this
prevents.

### 1.4 Install flow and permissions

| Step | Caller must hold |
|---|---|
| install | `settings:manage` (the gate; it is also the declared permission) |
| enable | `settings:manage` |
| configure | `settings:manage` |
| create a channel of the kind | `settings:manage` for a platform channel; `project:write` for a project channel |
| disable | `settings:manage` |

The declared permission is intentionally the same string as the gate: this extension changes a
platform-wide notification path, so an operator who may not change platform settings must not be
able to turn it on. `access.scopes` includes `project` because a project owner may create a
project-scoped channel after the platform operator has enabled the kind.

The install body therefore carries the server URL and token as secrets, and the channel body
carries the topic:

```json
{
  "extensionId": "deployer.ntfy",
  "version": "1.0.0",
  "config": {},
  "secrets": {
    "serverUrl": "https://ntfy.example.com",
    "token": "tk_…"
  }
}
```

```json
{
  "kind": "deployer.ntfy",
  "scope": "platform",
  "name": "Platform alerts",
  "fields": { "topic": "deployer-alerts" }
}
```

`topic` is a contribution field, not an install field: one install can serve several channels with
different topics. The channel create path reads the install's sealed `serverUrl`/`token`, composes
the target, and writes the channel row's sealed target and auth secret; the install values are never
returned to the channel owner. The channel write input gains `fields` in the same change that widens
`ChannelKind` to `string` (23 §6.4); the existing `target` and `signing_secret` columns keep their
meaning.

### 1.5 Lifecycle and failure

| Event | Behaviour |
|---|---|
| enable, convergence pending | install state `degraded`; the kind is absent from the new-channel picker; existing channels of the kind keep their rows and fail with `no adapter registered for 'deployer.ntfy'` |
| enable, converged | contribution registers into `ChannelAdapterRegistry`; the kind appears in the picker |
| one delivery fails | `notification_deliveries` row `status:'failed'`, `statusCode`, `error`; dispatcher returns `NotificationDispatchFailed`; the outbox retries |
| five failures in five minutes | install flips to `degraded`; new channels of the kind are refused; existing channels still record honest failures |
| disable | remove the kind from the registry before writing the row; existing channel rows remain, and a delivery is an honest failure naming the kind (the registry's own rule) |
| uninstall | refused with `ExtensionRefused{reason:'in-use'}` while any channel row references the kind; the operator migrates or deletes the channels first |
| upgrade | staged and converged; the channel row keeps the kind, the adapter changes only after activation; a delivery already in flight finishes on the version it started with |

The "no silent skip" rule is the one `ChannelAdapterRegistry` already documents
(`.../channels/registry.ts`): a kind without a registered adapter is a recorded failure, never a
no-op.

### 1.6 Delivery attempts and health

`NotificationDispatcher.send` (`apps/api/shared/src/core/modules/notifications/dispatcher/dispatcher.ts`)
records one row per attempt, keyed by `(event_id, channel_id)`, so a retry cannot double-send to a
channel that succeeded:

```json
{
  "eventId": "c1f0…",
  "channelId": "9a12…",
  "status": "failed",
  "statusCode": 401,
  "error": "ntfy answered 401 (access token rejected)",
  "createdAt": "2026-11-28T10:12:44.001Z"
}
```

The test button is a real delivery, not a fabrication: `NotificationDispatcher.testChannel`
(`dispatcher.ts`) writes a delivery row before returning, with
`eventType: 'notification.test'`, `severity: 'info'`, and a body that says the channel is
configured. It reaches the operator through
`apps/api/tier/bff/src/modules/integrations/services/notifications.service.ts` (`testChannel`) and
the BFF controller (`.../integrations/controllers/notifications.controller.ts`).

Reads never expose the target or the token: `NotificationChannelView.maskedTarget` keeps the origin
and the last four characters of the path, and the BFF's `toChannel` mapper attaches only the latest
delivery attempt (`apps/api/tier/bff/src/modules/integrations/mappers/mappers.ts`). The install health page
adds convergence and `extension_events`; the channel list adds "last attempt" from
`notification_deliveries`.

### 1.7 Code seam

| Concern | File |
|---|---|
| adapter registry (`register`, `get`, `kinds`) | `apps/api/shared/src/core/modules/notifications/channels/registry.ts` |
| existing adapters + signing | `apps/api/shared/src/core/modules/notifications/channels/adapters/adapters.ts` |
| registry wiring at boot | `apps/api/shared/src/core/modules/notifications/notifications.module.ts` |
| dispatch, test event, delivery recording | `apps/api/shared/src/core/modules/notifications/dispatcher/dispatcher.ts` |
| channel/target/delivery tables | `packages/schema/src/global/platform/notifications.ts` |
| SSRF guard | `apps/api/shared/src/core/modules/notifications/ssrf/ssrf.ts` |
| BFF test/read model | `apps/api/tier/bff/src/modules/integrations/services/notifications.service.ts`, `.../mappers.ts` |
| masked target | `apps/api/shared/src/core/modules/notifications/channels-service/channels-service.ts` (`maskTarget`) |

### 1.8 Disabled / degraded presentation

- Installed list: `deployer.ntfy`, pinned `1.0.0`, badge `Disabled` or `Degraded`, never a green
  dot from an unread source.
- New-channel picker: the `ntfy` kind is absent while disabled, with the reason on the detail page.
- Existing channels: listed with the kind name and the last delivery failure; "Send test" returns
  the recorded failure, not a success.
- Detail page: blocked nodes (mesh-wide: the one placement that is behind), last `extension_events`
  rows, and the exact reason (`deployer.ntfy is degraded: 5 consecutive delivery failures`).
- Attention: one row of kind `'extension'` per degraded install (23 §4.4 adds `'extension'` to
  `attentionKindSchema` in `packages/contracts/bff/modules/attention/attention.ts` and emits it from
  `apps/api/tier/bff/src/modules/attention/derive-attention-items/derive-attention-items.ts`).

### 1.9 Acceptance test

`apps/api/shared/src/core/modules/notifications/channels/registry.spec.ts` (new, next to the existing
`channels/adapters/adapters.spec.ts`) with a fake webhook-class kind:

1. register the kind, dispatch `service.down`, assert one `delivered` row;
2. disable the install, assert `adapters.get(kind)` is `null` and the next dispatch records
   `status:'failed'` whose `error` names `deployer.ntfy` — no throw, no silent skip;
3. `testChannel` writes a delivery row before returning and the BFF read model returns
   `maskedTarget` only;
4. an install whose `serverUrl` host is outside `access.egress` is refused with
   `egress-not-declared`;
5. five failures in five minutes flip the install to `degraded` and a new channel of the kind is
   refused with the extension named.

---

## 2. `deployer.buildpacks` — an in-process builder

### 2.1 Manifest

```json
{
  "manifestVersion": 1,
  "id": "deployer.buildpacks",
  "name": "CNCF buildpacks",
  "version": "1.0.0",
  "publisher": {
    "id": "deployer",
    "displayName": "Deployer",
    "homepage": "https://deployer.dev"
  },
  "description": "Build an image with the pack CLI and a CNCF builder image.",
  "license": "Apache-2.0",
  "engines": {
    "platform": "^1.4.0",
    "protocol": 1
  },
  "kinds": ["builder"],
  "runs": {
    "class": "in-process",
    "entry": "@deployer/ext-buildpacks"
  },
  "access": {
    "permissions": ["service:deploy"],
    "scopes": ["service"],
    "egress": ["ghcr.io", "docker.io", "registry-1.docker.io"],
    "secrets": []
  },
  "config": {
    "version": 1,
    "fields": [
      {
        "key": "builderImage",
        "section": "runner",
        "label": "Builder image",
        "hint": "A CNCF builder image. Pin it by digest for reproducible builds.",
        "control": {
          "type": "text",
          "format": "label",
          "maxLength": 256
        },
        "checks": [
          {
            "code": "check_failed",
            "message": "A builder image is required.",
            "when": { "op": "falsy", "key": "builderImage" }
          },
          {
            "code": "check_failed",
            "message": "Pin the builder image by digest.",
            "when": {
              "not": {
                "op": "matches",
                "key": "builderImage",
                "pattern": "@sha256:[a-f0-9]{64}$"
              }
            }
          }
        ]
      },
      {
        "key": "cache",
        "section": "runner",
        "label": "Cache layers",
        "hint": "Reuse the previous build's layers when the builder supports it.",
        "control": {
          "type": "toggle",
          "onLabel": "On",
          "offLabel": "Off"
        },
        "default": true
      }
    ]
  },
  "contributions": {
    "builders": [
      {
        "id": "buildpack",
        "label": "Buildpacks (CNB)",
        "description": "Build with the pack CLI and a CNCF builder image.",
        "producesDockerfile": false
      }
    ]
  }
}
```

`buildpack` is already a member of `DEPLOYMENT_BUILDER_KINDS`
(`packages/contracts/entities/src/entities/deployment/kinds.schema.ts`), so Phase 1's closed enum
does not need a new member. The extension replaces the hardcoded
`BuildpackFamilyBuilderStrategy('buildpack', engine, PACK)` entry in
`apps/api/tier/runtime/src/modules/deployment/deployment.module.ts`; the strategy class stays as the
implementation the entry module wraps.

### 2.2 The contract it implements

The entry module's default export is a `BuilderStrategy`
(`apps/api/tier/runtime/src/modules/deployment/builders/base/builder-strategy.interface.ts`):

```ts
export type BuilderStrategy = {
    readonly builderType: string
    isAvailable(): boolean
    unavailableReason(): string
    build(context: BuilderStrategyContext): Effect.Effect<
        BuilderStrategyResult,
        BuilderStrategyFailure
    >
}
```

The first-party entry (`packages/ext-buildpacks/src/index.ts`, the module the manifest names) is a
thin object over the existing `BuildpackFamilyBuilderStrategy`. Its shape is the runtime's
`BuilderStrategy`; the wrapper in the next section adapts the entry's failure to
`RuntimeInvalid`, so the entry package never imports an app module:

```ts
const install = {
    enabled: false,
    converged: false,
    reason: 'deployer.buildpacks is not enabled',
}

export default {
    builderType: 'buildpack',
    isAvailable: () => install.enabled && install.converged && hasPack(),
    unavailableReason: () =>
        install.enabled && install.converged
            ? 'the pack CLI is not installed on this node'
            : install.reason,
    // Effect<{ image: string | null }, BuildpackFailure>; the wrapper maps the failure.
    build: (context) => runPackBuild(context),
}
```

`isAvailable()` is synchronous because `BuilderRegistry.supportedBuilders()` calls it while
rendering the catalog; the install state it reads is the same live resolver the extension gate
writes, so a disable is visible without rebuilding the registry.

### 2.2.1 Install flow and permissions

| Step | Caller must hold |
|---|---|
| install | `settings:manage` (gate) + `service:deploy` (declared) |
| enable | `settings:manage` + `service:deploy` |
| configure | `settings:manage` + `service:deploy` |
| disable | `settings:manage` + `service:deploy` |

`service:deploy` is the declared permission because enabling this contribution changes how a
service becomes an image. The operator who may not deploy a service must not be able to swap its
builder.

### 2.3 How `BuilderRegistry` resolves it

`BuilderRegistry` (`.../builders/builder-registry.service.ts`) is constructed from an array. The
module's `BUILDER_STRATEGIES` factory gains one source:

```ts
// apps/api/tier/runtime/src/modules/deployment/builders/extension-builder.strategies.ts (target)
type ResolvedBuilder = ResolvedContribution & {
    /** Joined from the manifest by the resolver; `runs.class: 'in-process'` only. */
    readonly entry: string
}

export function extensionBuilderStrategies(
    resolved: readonly ResolvedBuilder[],
    loadEntry: (entry: string) => BuilderStrategy
): readonly BuilderStrategy[] {
    return resolved.map(
        (contribution) =>
            new ExtensionBuilderStrategy(contribution, loadEntry(contribution.entry))
    )
}
```

```ts
// deployment.module.ts, BUILDER_STRATEGIES factory
return [
    publish(new DockerfileBuilderStrategy(engine)),
    publish(new DockerComposeBuilderStrategy(engine)),
    publish(new BuildpackFamilyBuilderStrategy('nixpacks', engine, NIXPACKS)),
    publish(new BuildpackFamilyBuilderStrategy('railpack', engine, RAILPACK)),
    // buildpack is now supplied by deployer.buildpacks, not by this array
    ...extensionBuilderStrategies(extensionContributions('builder'), loadEntry),
]
```

`ExtensionBuilderStrategy` delegates `builderType`, `isAvailable()`, `unavailableReason()` and
`build()` to the entry, wrapped by `invoke()` (`packages/extensions/src/invoke.ts`), which applies
the manifest timeout and maps every failure to
`ExtensionFailed{extensionId, version, kind:'builder', cause}`. `supportedBuilders()` therefore
returns the truth:

```json
[
  { "builderType": "dockerfile", "available": true, "reason": null },
  { "builderType": "buildpack", "available": false, "reason": "deployer.buildpacks is disabled or not converged" }
]
```

`resolve('buildpack')` returns `RuntimeInvalid` naming the extension and the reason. It never falls
back to `dockerfile`: a builder that silently becomes another builder is the failure the registry's
own comment warns about. The map entry may stay registered so `supportedBuilders()` can name the
reason; the resolver gate is `isAvailable()`, and a disabled contribution cannot resolve. That is
the same fail-closed outcome as removing the entry, with a better error.

### 2.4 Disabled mid-release

The claim is the boundary. A deployment job records
`{ extensionId: 'deployer.buildpacks', version: '1.0.0' }` when it resolves the builder. Then:

| Moment | Behaviour |
|---|---|
| job J claimed at `t0` | J holds the strategy object and the pinned version |
| operator disables at `t1` | the resolver flips `isAvailable()` false **before** the install row is written |
| J is still building | it finishes on `1.0.0`; its logs carry `metadata.extensionId` / `metadata.extensionVersion` |
| new job J2 at `t2` | `resolve('buildpack')` fails with `RuntimeInvalid: Builder 'buildpack' is registered but unavailable: deployer.buildpacks is disabled`; the deployment fails naming the extension, not a generic build error |
| disable lands on node B later | node B reports the disabled state; no new work that could land on B is accepted until it converges |
| upgrade to `1.0.1` | staged and converged; J2 claims `1.0.1`; J still finishes on `1.0.0`; two versions never serve new work at once |

The job resume path is the same rule: a resumed claim pinned to `1.0.0` may finish even if the
install is disabled meanwhile; a job without a claim must resolve again and is refused.

### 2.5 Config validation

| Condition | Error |
|---|---|
| `builderImage` is empty | `settings_invalid` (`check_failed`, "A builder image is required") |
| `builderImage` is a floating tag when the publisher's check requires a digest | `settings_invalid` (`check_failed`, "Pin the builder image by digest") |
| a key not in `config.fields` | `settings_invalid` (`unknown_key`) |
| `pack` is not installed on the node | not a config error: `supportedBuilders()` reports `available:false`, `resolve` refuses with the node reason |
| manifest `engines.platform` does not match `DEPLOYER_VERSION` | `ExtensionRefused{reason:'incompatible-platform'}` |
| contribution id is not in `DEPLOYMENT_BUILDER_KINDS` | `ExtensionRefused{reason:'schema'}` (the Phase 1 drift guard) |

The distinction matters: a bad value is a settings error the form can point at; a missing toolchain
is an environment state the catalog reports without lying.

### 2.6 Code seam

| Concern | File |
|---|---|
| contract | `apps/api/tier/runtime/src/modules/deployment/builders/base/builder-strategy.interface.ts` |
| registry | `apps/api/tier/runtime/src/modules/deployment/builders/builder-registry/builder-registry.service.ts` |
| array construction | `apps/api/tier/runtime/src/modules/deployment/deployment.module.ts` (`BUILDER_STRATEGIES`, `BuilderRegistry`) |
| existing pack implementation to wrap | `apps/api/tier/runtime/src/modules/deployment/builders/strategies/buildpack-family-builder.strategy.ts` |
| callers | `apps/api/tier/runtime/src/modules/deployment/builders/deployment-artifact-builder/deployment-artifact-builder.service.ts` |
| catalog truth | `BuilderRegistry.supportedBuilders()`; the dashboard builder list must read it, not `packages/utils/provider-schema/src/catalog/builders.ts` |

### 2.7 Disabled / degraded presentation

- Builder picker: `buildpack` shown disabled with the reason from `supportedBuilders()`, not removed
  silently; a service already saved with `builderId:'buildpack'` keeps the value and shows
  "unsupported (extension disabled)" on the service page.
- Deploy: refused before the build starts, naming `deployer.buildpacks` and the blocked nodes when
  the install is degraded for convergence.
- Installed list: badge `Disabled`/`Degraded`, pinned version, node table with each node's state.
- Attention: one `'extension'` row; the deployment that failed because of it is not a generic
  "build failed" (`deployment_logs.metadata.extensionId`).
- The catalog page never offers a builder whose `available` is false as a live option; it either
  hides it or shows it disabled with the reason.

### 2.8 Acceptance test

`apps/api/tier/runtime/src/modules/deployment/builders/builder-registry/builder-registry.service.spec.ts` (extend):

1. a registered extension strategy with `isAvailable() === false` appears in
   `supportedBuilders()` as `available:false` with the extension reason;
2. `resolve('buildpack')` fails with `RuntimeInvalid` whose message names `deployer.buildpacks`;
3. a build started before the disable completes, and a resolve after the disable fails — the
   in-flight claim is not cancelled;
4. no fallback: `resolve('buildpack')` never returns the `dockerfile` strategy;
5. `packages/extensions/src/kinds.spec.ts` asserts `buildpack` is in
   `DEPLOYMENT_BUILDER_KINDS` (the Phase 1 drift guard in 23 §6.8).

---

## 3. `deployer.securityHeaders` — canonical id `deployer.security-headers`

### 3.1 Manifest

```json
{
  "manifestVersion": 1,
  "id": "deployer.security-headers",
  "name": "Security headers",
  "version": "1.0.0",
  "publisher": {
    "id": "deployer",
    "displayName": "Deployer",
    "homepage": "https://deployer.dev"
  },
  "description": "A headers middleware with HSTS, nosniff, frame and referrer policy.",
  "license": "Apache-2.0",
  "engines": {
    "platform": "^1.4.0",
    "protocol": 1
  },
  "kinds": ["middleware-kind"],
  "runs": {
    "class": "in-process",
    "entry": "@deployer/ext-security-headers"
  },
  "access": {
    "permissions": ["edge:manage"],
    "scopes": ["project", "service"],
    "egress": [],
    "secrets": []
  },
  "config": {
    "version": 1,
    "fields": []
  },
  "contributions": {
    "middlewareKinds": [
      {
        "id": "headers",
        "label": "Security headers",
        "description": "HSTS, nosniff, frame options and referrer policy.",
        "version": 1,
        "traefikKey": "headers",
        "phase": 2,
        "fields": [
          {
            "key": "stsSeconds",
            "section": "routing",
            "label": "HSTS max age",
            "hint": "0 disables HSTS; a positive value requires HTTPS.",
            "control": {
              "type": "number",
              "min": 0,
              "max": 63072000,
              "unit": "s"
            },
            "default": 31536000
          },
          {
            "key": "frameOptions",
            "section": "routing",
            "label": "Frame options",
            "hint": "Deny, same origin, or a custom value.",
            "control": {
              "type": "select",
              "source": {
                "kind": "static",
                "options": [
                  { "value": "deny", "label": "Deny" },
                  { "value": "sameorigin", "label": "Same origin" },
                  { "value": "custom", "label": "Custom" }
                ]
              }
            },
            "default": "deny"
          },
          {
            "key": "customFrameOptions",
            "section": "routing",
            "label": "Custom frame options",
            "hint": "Only when frame options is Custom.",
            "control": {
              "type": "text",
              "format": "label",
              "maxLength": 128
            },
            "checks": [
              {
                "code": "check_failed",
                "message": "A custom frame options value is required.",
                "when": {
                  "all": [
                    { "op": "eq", "key": "frameOptions", "value": "custom" },
                    { "op": "unset", "key": "customFrameOptions" }
                  ]
                }
              }
            ]
          },
          {
            "key": "contentTypeNosniff",
            "section": "routing",
            "label": "No-sniff",
            "hint": "Send X-Content-Type-Options: nosniff.",
            "control": {
              "type": "toggle",
              "onLabel": "On",
              "offLabel": "Off"
            },
            "default": true
          },
          {
            "key": "referrerPolicy",
            "section": "routing",
            "label": "Referrer policy",
            "hint": "The Referrer-Policy value.",
            "control": {
              "type": "select",
              "source": {
                "kind": "static",
                "options": [
                  { "value": "no-referrer", "label": "No referrer" },
                  { "value": "strict-origin-when-cross-origin", "label": "Strict origin" },
                  { "value": "same-origin", "label": "Same origin" }
                ]
              }
            },
            "default": "strict-origin-when-cross-origin"
          }
        ]
      }
    ]
  }
}
```

`traefikKey` must be on the runtime's static allow-list for the deployed Traefik version
(`kinds/traefik-v3.6.keys.ts`, doc 22 §3.3 rule 2). `headers` is; `ipWhiteList` is not, so a
manifest naming it is refused at registration, never at publish.

The contribution id is `headers`, the same id doc 22 gives the built-in kind, because doc 22
invariant 3 allows one kind per Traefik key. In Phase 1 this manifest is the kind's declaration; the
inline `.headers()` use in `MiddlewareBuilder` is the code being retired, not a second registered
kind. If the same image also registers a built-in `headers` kind, remove it in this commit: the
core-wins rule (23 §6.7) would otherwise shadow the contribution and the seam would prove nothing.
The extension id `deployer.security-headers` names the publisher package, not the Traefik kind.

### 3.2 Schema, validate, requirements, render

The manifest declares identity and the parameter form. The executable kind is the entry module's
default export, implementing the doc 22 contract
(`apps/api/tier/fleet/src/modules/ingress/kinds/kind.ts`, target):

```ts
import z from 'zod/v4'
import type { MiddlewareKind, ValidationIssue } from './kind'

const schema = z.object({
    stsSeconds: z.number().int().min(0).max(63_072_000).default(31_536_000),
    frameOptions: z.enum(['deny', 'sameorigin', 'custom']).default('deny'),
    customFrameOptions: z.string().min(1).max(128).optional(),
    contentTypeNosniff: z.boolean().default(true),
    referrerPolicy: z
        .enum(['no-referrer', 'strict-origin-when-cross-origin', 'same-origin'])
        .default('strict-origin-when-cross-origin'),
})

export const securityHeadersKind: MiddlewareKind = {
    id: 'headers',
    version: 1,
    label: 'Security headers',
    description: 'HSTS, nosniff, frame options and referrer policy.',
    schema,

    validate(config, ctx): ValidationIssue[] {
        const issues: ValidationIssue[] = []
        if (config.stsSeconds > 0 && ctx.facts.tls === 'none') {
            issues.push({
                code: 'needs-tls',
                message:
                    'HSTS needs HTTPS, and no lane serves HTTPS. Set stsSeconds to 0 or enable a TLS lane.',
            })
        }
        if (config.frameOptions === 'custom' && config.customFrameOptions === undefined) {
            issues.push({
                code: 'frame-options-required',
                message: 'A custom frame options value is required.',
            })
        }
        if (config.frameOptions !== 'custom' && config.customFrameOptions !== undefined) {
            issues.push({
                code: 'frame-options-exclusive',
                message:
                    'customFrameOptions is only valid when frameOptions is custom.',
            })
        }
        return issues
    },

    requirements: {
        traefik: '3.6',
        // TLS is conditional on stsSeconds, so it is a validate() issue, not a hard
        // kind requirement. A hard `tls: true` would refuse HSTS-disabled use on HTTP.
    },

    render(config) {
        return {
            attach: 'middleware',
            key: 'headers',
            value: {
                stsSeconds: config.stsSeconds,
                stsIncludeSubdomains: config.stsSeconds > 0,
                stsPreload: config.stsSeconds > 0,
                frameDeny: config.frameOptions === 'deny',
                customFrameOptionsValue:
                    config.frameOptions === 'custom'
                        ? config.customFrameOptions
                        : undefined,
                contentTypeNosniff: config.contentTypeNosniff,
                referrerPolicy: config.referrerPolicy,
            },
        }
    },

    phase: 2,
}
```

Registration checks three things before the kind is visible:

1. the kind's `schema` keys are exactly the manifest's `fields` keys (a manifest cannot advertise
   one form and validate another);
2. `traefikKey` is in the allow-list for the deployed Traefik version;
3. `source` is `'extension'` with the extension id, and registration happens only while the install
   is `enabled` and converged (23 §6.5).

`render` is the only place the Traefik key `headers` appears; the compiler must not know it (doc 22
invariant 3). `KindContext` carries the chain's other entries and the registry's `CapabilityFacts`,
so `validate` can check TLS and sibling definitions while `requirements` stays the declarative subset
of the same facts. `requirements.traefik` is checked on every compile, per lane, so a runtime older
than 3.6 refuses the kind instead of publishing a key it cannot enforce.

### 3.3 Why third parties cannot ship executable middleware in Phase 1

Four independent reasons, each a code path rather than a policy sentence:

1. `runs.class: 'in-process'` is refused for any publisher other than `deployer`
   (`ExtensionRefused{reason:'third-party-not-allowed'}`, 23 §3.2). A third-party manifest cannot
   get a middleware renderer into the image.
2. Phase 2's `worker` class explicitly excludes `middleware-kind` and `settings-field-kind`
   (23 §5.4): those execute in core request paths and cannot be isolated by a container.
3. `MiddlewareKindRegistry.register` accepts only a kind whose `traefikKey` is on
   `kinds/traefik-v3.6.keys.ts`; an unknown key is refused at registration (doc 22 §3.3 rule 2).
4. A middleware change is applied to the **ingress document**, not to a service workload. A broken
   or malicious renderer can remove an auth check from every route on the lane, which is exactly
   the class of change the platform reserves for its own release.

The marketplace changes who may publish; it does not change this interface (doc 22 §3.3 rule 4).

### 3.4 Install flow and permissions

| Step | Caller must hold |
|---|---|
| install | `settings:manage` + `edge:manage` |
| enable | `settings:manage` + `edge:manage` |
| create/update a definition of the kind | `edge:manage` (doc 22's finer `service:ingress:write` / `ingress:manage-platform` land later; until then `edge:manage` is the real catalogue permission) |
| disable | `settings:manage` + `edge:manage` |

The install gate and the authoring gate are separate: installing the kind does not let a
project-scoped author use it; the definition write still checks `edge:manage`.

### 3.5 Config validation

The kind's parameters are validated in two layers:

| Layer | Failure |
|---|---|
| the kind's `schema` (its keys must match the manifest `fields`) | `settings_invalid` (`check_failed`) with the field path |
| `validate(config, ctx)` | `MIDDLEWARE_CONTRACT_INVALID` (422 at save) with the kind's message |
| `requirements` vs `CapabilityFacts` | `MIDDLEWARE_UNSUPPORTED` ("This middleware needs Traefik ≥ 3.6") |
| HSTS on a lane with `tls: 'none'` | `validate` issue, saved refused |
| `frameOptions: 'custom'` with no custom value | `validate` issue |
| `frameOptions: 'deny'` with a custom value | `validate` issue |
| unknown `kind` in a stored definition | `MIDDLEWARE_KIND_UNKNOWN`, route not published |
| `kindVersion` with no schema | `MIDDLEWARE_VERSION_UNSUPPORTED`, route not published |

A route with any refused entry is not published; the ingress keeps serving the last good
configuration (doc 22 §4.1). Nothing is dropped silently.

### 3.6 Disabled / degraded presentation

- `GET /ingress/kinds` stops listing `headers`; every editor that would offer it omits it.
- Existing definitions keep `kind: 'headers'` + `kindVersion: 1` and become inert; the
  compiler reports `MIDDLEWARE_KIND_UNKNOWN` and the route is not published. The dashboard shows
  "definition is inert: the extension is disabled" with a link to the install, not a silent removal.
- The last published snapshot keeps serving; disabling an extension never removes a live auth or
  header rule until a new publish succeeds.
- The chain editor shows the entry greyed with the reason; "Explain" reports the step as inert.
- Attention: one `'extension'` row; the detail page lists every inert definition and its routes.

### 3.7 Code seam

| Concern | File |
|---|---|
| kind contract (target, doc 22 §3) | `apps/api/tier/fleet/src/modules/ingress/kinds/kind.ts` |
| registry (target) | `apps/api/tier/fleet/src/modules/ingress/kinds/registry.ts` |
| allow-list | `apps/api/tier/fleet/src/modules/ingress/kinds/traefik-v3.6.keys.ts` |
| existing low-level builder the renderer may use | `apps/api/shared/src/core/modules/traefik/config-builder/builders/middleware-builder.ts` |
| current static middleware list being retired | `apps/api/tier/project/src/modules/group/settings-schema/settings-schema.data.ts` (`routing.middlewares`) |

The files marked target are specified by doc 22 §3 and are not present today; the current code has
`MiddlewareBuilder` but no registry. This example is the install gate over that registry, not a
second seam.

### 3.8 Acceptance test

`apps/api/tier/fleet/src/modules/ingress/kinds/__tests__/kinds.spec.ts` (doc 22 §12):

1. a valid config renders `attach:'middleware', key:'headers'` with `stsSeconds`, `frameDeny`,
   `contentTypeNosniff` and `referrerPolicy`;
2. `stsSeconds > 0` with `facts.tls === 'none'` returns the "needs HTTPS" issue;
3. `frameOptions:'custom'` without a custom value and with one are the two expected outcomes;
4. a manifest naming `traefikKey:'ipWhiteList'` is refused at registration;
5. disabling the install removes the kind from `list()`; a route referencing it compiles to
   `MIDDLEWARE_KIND_UNKNOWN` and does not publish; the previous `GET
   /internal/ingress/traefik-config` document is unchanged;
6. a `source:'extension'` kind is only registered while the install is enabled and converged;
7. a non-`deployer` publisher requesting `in-process` is refused with
   `third-party-not-allowed`.

---

## 4. `deployer.ghcrPull` — canonical id `deployer.ghcr-pull`

### 4.1 Manifest

```json
{
  "manifestVersion": 1,
  "id": "deployer.ghcr-pull",
  "name": "GitHub Container Registry credentials",
  "version": "1.0.0",
  "publisher": {
    "id": "deployer",
    "displayName": "Deployer",
    "homepage": "https://deployer.dev"
  },
  "description": "Provide pull credentials for ghcr.io to node-local builds and deploys.",
  "license": "Apache-2.0",
  "engines": {
    "platform": "^1.4.0",
    "protocol": 1
  },
  "kinds": ["provider"],
  "runs": {
    "class": "in-process",
    "entry": "@deployer/ext-ghcr-pull"
  },
  "access": {
    "permissions": ["registry:write"],
    "scopes": ["node"],
    "egress": ["ghcr.io"],
    "secrets": ["token"]
  },
  "config": {
    "version": 1,
    "fields": [
      {
        "key": "host",
        "section": "providers",
        "label": "Registry host",
        "hint": "The image-reference host. This provider only answers for ghcr.io.",
        "control": {
          "type": "text",
          "format": "hostname"
        },
        "default": "ghcr.io",
        "checks": [
          {
            "code": "check_failed",
            "message": "This provider only answers for ghcr.io.",
            "when": {
              "not": { "op": "eq", "key": "host", "value": "ghcr.io" }
            }
          }
        ]
      },
      {
        "key": "username",
        "section": "providers",
        "label": "Username",
        "hint": "The GitHub account or bot that owns the token.",
        "control": {
          "type": "text",
          "format": "label",
          "maxLength": 128
        },
        "checks": [
          {
            "code": "check_failed",
            "message": "A username is required.",
            "when": { "op": "falsy", "key": "username" }
          }
        ]
      },
      {
        "key": "token",
        "section": "providers",
        "label": "Personal access token",
        "hint": "Write-only. Needs read:packages for pull-only use.",
        "control": {
          "type": "text",
          "format": "label",
          "maxLength": 512
        }
      }
    ]
  },
  "contributions": {
    "providers": [
      {
        "id": "ghcr",
        "label": "GitHub Container Registry",
        "description": "Pull credentials for ghcr.io.",
        "providerKind": "registry"
      }
    ]
  }
}
```

`providerKind: 'registry'` is one of the five provider kinds in the manifest
(`code | dns | registry | edge | secrets`). The contribution is node-local because a build or pull
happens on the node that runs the work; the credential must exist there, not only on the leader.

### 4.1.1 Install flow and permissions

| Step | Caller must hold |
|---|---|
| install | `settings:manage` (gate) + `registry:write` (declared) |
| enable | `settings:manage` + `registry:write` |
| configure | `settings:manage` + `registry:write` |
| disable | `settings:manage` + `registry:write` |

`registry:write` is the same permission the existing Settings → Image registries screen checks
(`packages/auth/src/authz/definition.ts`, resource `registry`). The extension does not create a
second registry screen or a second credential permission.

### 4.2 The provider contract and the existing seam

The closest existing contract is `DeploymentSourceProvider`
(`apps/api/tier/fleet/src/modules/providers/base/source-provider.interface.ts`) and the DNS registry
pattern (`.../providers/dns/shared/dns-provider-registry.service.ts`, `REGISTERED_PROVIDERS`). The
registry-credential seam is in the runtime:

```ts
// apps/api/tier/runtime/src/modules/runners/registry-credentials.service.ts
export type RegistryCredentialsShape = {
    readonly list: () => Effect.Effect<RegistryCredential[], RuntimeInvalid, RegistryCredentialsRequirements>
    readonly authForImage: (image: string) => Effect.Effect<ReturnType<typeof toRegistryAuthConfig> | null, RuntimeInvalid, RegistryCredentialsRequirements>
}
```

The extension entry module's default export is a credential provider:

```ts
// packages/ext-ghcr-pull/src/index.ts
import { Effect } from 'effect'
import type { RegistryCredential } from '@deployer/docker'

export type RegistryCredentialProvider = {
    readonly providerType: string
    readonly credential: (config: {
        host: string
        username: string
        token: string
    }) => Effect.Effect<RegistryCredential, ExtensionFailed>
}

export default {
    providerType: 'ghcr',
    credential: (config) =>
        Effect.succeed({
            host: config.host,
            username: config.username,
            password: config.token,
        }),
} satisfies RegistryCredentialProvider
```

`RegistryCredentials.list()` merges the core `registries` rows with the enabled extension
providers:

```ts
const core = rows
    .filter((row) => row.isActive && row.password.length > 0)
    .map((row) => ({ host: row.host, username: row.username, password: row.password }))

const fromExtensions = extensionRegistryCredentials(resolved) // invokes each enabled provider

return [...core, ...fromExtensions]
```

`authForImage` uses `imageRegistryHost` / `sameRegistryHost` from `@deployer/docker`, so
`ghcr.io/acme/app:tag` resolves the `ghcr` credential and a core row for the same host wins (core >
extension, 23 §6.7). The wrapper maps the entry's `ExtensionFailed` to the service's `RuntimeInvalid`
before the registry sees it, so a provider failure names the extension and the method keeps one error
type. A registry the platform has a credential for but cannot use is a failure, not an anonymous
pull; the existing comment in `registry-credentials.service.ts` is the rule.

### 4.3 Secret handling

Three layers, all existing code:

1. **At rest** — the install's `token` is written to `extension_config_secrets.value`, an
   `encryptedText` column (`packages/schema/src/codecs/codec-registry.ts`). This is the same
   protection as `registries.password` (`packages/schema/src/global/fleet/registries.ts`) and
   `notification_channels.target`. It is never in `extension_installs.config jsonb`.
2. **On read** — the BFF returns `{ key: 'token', configured: true, maskedHint: '…a1b2' }`; no
   procedure returns the value. The precedent is the integration mapper's "the target is never
   returned" rule (`apps/api/tier/bff/src/modules/integrations/mappers/mappers.ts`).
3. **Per node** — a node-local extension's secret is sealed for that node, not put in the desired
   payload. The leader computes recipients from the roster's
   `agentInfo.overlay.wireguardKey` (`packages/contracts/node-agent/mesh/roster/exchange.ts`) and
   calls `sealBox` (`apps/api/shared/src/core/modules/secrets/sealed-box.ts`):

```ts
const box = await sealBox({
    id: `ext:${installId}:token`,
    purpose: 'deployer.ghcr-pull',
    plaintext: token,
    recipients: nodeRoster.map((node) => ({
        nodeId: node.nodeId,
        publicKey: node.overlay.wireguardKey,
    })),
})

// published under the roster key the mesh already replicates:
// sealedSecretSettingKey('ext:<installId>:token') === 'sealed-secret.ext:<installId>:token'
```

The node opens it with `openBox` in
`apps/api/tier/node-agent/src/modules/node/services/sealed-secrets.service.ts`. For an in-process
builder the runtime obtains the opened value from that node-local secret holder; the leader never
holds the plaintext. A node without a wrap (revoked, or joined after the seal) cannot read it.
Revocation re-seals under a new data key with `rewrapBox`, so a node that kept the old box learns
nothing (the sealed-box header comment is the rule).

The desired-state payload never contains the token:
`{ revision, pinned: [{ id, version, digest, configRef }] }`. `configRef` names the sealed roster
entry; the value is delivered by the mesh's `sealed-secret.` namespace, gated per node.

### 4.4 Per-node convergence

| Node state | Result |
|---|---|
| node reports `active/healthy` | the credential is usable on that node |
| node reports `stale` (pinned version differs) | install is `degraded`; new builds/pulls that could land on that node are refused naming it |
| node has no wrap for the current seal | `openBox` returns `null`; the node reports `failed`; the install is degraded |
| node offline | it keeps its last pinned version and reports drift on reconnect; it never invents a version |
| upgrade | staged and converged per node; a build that started on `1.0.0` finishes on `1.0.0`; new work claims `1.0.1` |

The per-node row is `extension_node_state` (`node_id`, `extension_id`, `version`, `state`, `health`,
`last_error`), and the leader writes desired state only while it holds the existing control-plane
lease (`apps/api/shared/src/core/modules/database/services/control-plane-leader.service.ts`). A
report is an idempotent upsert keyed `(node_id, extension_id)`, so a failover cannot fork it.

### 4.5 Config validation

| Condition | Error |
|---|---|
| `host` is not `ghcr.io` | `settings_invalid` (`check_failed`, "This provider only answers for ghcr.io") |
| `username` empty | `settings_invalid` (`check_failed`) |
| `token` sent in `config` instead of `secrets` | `settings_invalid` (`secret_literal`) |
| `token` empty | `settings_invalid` (`check_failed`, reports presence only) |
| `config.host` outside `access.egress` | `ExtensionRefused{reason:'egress-not-declared'}` |
| caller lacks `registry:write` | `Authz` denial |
| a core `registries` row exists for `ghcr.io` | install succeeds; the core credential wins at use and the extension contribution is reported `shadowed` |

The shadow case is not a failure: it is the deterministic conflict rule (23 §6.7) made visible.
The install detail page says "shadowed by the core ghcr.io credential".

### 4.6 Disabled / degraded presentation

- The build/pull path fails before the anonymous attempt: `RegistryCredentials.authForImage`
  returns `RuntimeInvalid` naming `deployer.ghcr-pull` and the node, so the operator does not chase
  a daemon `unauthorized`.
- The registry picker in Settings → Image registries shows the extension's host as
  "provided by deployer.ghcr-pull (disabled)" rather than an editable row.
- The install detail page lists nodes × state, the last error per node, and the seal generation.
- Attention: one `'extension'` row; a deployment that failed because of it carries
  `metadata.extensionId` in `deployment_logs`.

### 4.7 Code seam

| Concern | File |
|---|---|
| credential read/merge | `apps/api/tier/runtime/src/modules/runners/registry-credentials.service.ts` |
| engine auth payload | `apps/api/tier/runtime/src/modules/deployment/builders/registry-config.ts` |
| core registry rows | `packages/schema/src/global/fleet/registries.ts` |
| core registry service/read model | `apps/api/tier/fleet/src/modules/providers/registry/services/registries.service.ts` |
| sealing | `apps/api/shared/src/core/modules/secrets/sealed-box.ts` |
| node-side opening | `apps/api/tier/node-agent/src/modules/node/services/sealed-secrets.service.ts` |
| roster key | `packages/contracts/node-agent/mesh/roster/exchange.ts` |

### 4.8 Acceptance test

`apps/api/tier/runtime/src/modules/runners/registry-credentials.service.spec.ts` (extend):

1. an enabled `ghcr` provider answers `authForImage('ghcr.io/acme/app:tag')` with the token; a
   public image returns `null`;
2. a core `registries` row for `ghcr.io` wins over the extension (core > extension), and the
   extension is reported shadowed;
3. disabling the install makes `authForImage` fail naming `deployer.ghcr-pull`; no anonymous pull is
   attempted;
4. a node without a wrap cannot `openBox` the token, reports `failed`, the install is `degraded`,
   and a build that could land on that node is refused naming the node;
5. `rewrapBox` after a revocation produces a new data key; the revoked node's old box no longer
   opens;
6. the install/config read returns `{ configured, maskedHint }` and never the token.

---

## 5. `deployer.canaryPanel` — canonical id `deployer.canary-panel`

### 5.1 Manifest

```json
{
  "manifestVersion": 1,
  "id": "deployer.canary-panel",
  "name": "Canary status",
  "version": "1.0.0",
  "publisher": {
    "id": "deployer",
    "displayName": "Deployer",
    "homepage": "https://deployer.dev"
  },
  "description": "A read-only canary/rollout panel over the existing release procedures.",
  "license": "Apache-2.0",
  "engines": {
    "platform": "^1.4.0",
    "protocol": 1
  },
  "kinds": ["dashboard-panel", "cli-command"],
  "runs": {
    "class": "declarative"
  },
  "access": {
    "permissions": ["deployment:read", "service:read"],
    "scopes": ["service"],
    "egress": [],
    "secrets": []
  },
  "config": {
    "version": 1,
    "fields": []
  },
  "contributions": {
    "panels": [
      {
        "id": "canary",
        "label": "Canary status",
        "icon": "git-branch",
        "route": "/extensions/deployer.canary-panel/canary",
        "capability": "deployment:read",
        "view": {
          "blocks": [
            {
              "type": "stats",
              "procedure": "releases.insights",
              "keys": ["totals.releases", "totals.successRate"]
            },
            {
              "type": "table",
              "procedure": "releases.list",
              "columns": [
                { "key": "serviceName", "label": "Service" },
                { "key": "status", "label": "Status", "format": "status" },
                { "key": "environment", "label": "Environment" },
                { "key": "createdAt", "label": "Started", "format": "instant" },
                { "key": "durationMs", "label": "Duration", "format": "duration" }
              ]
            },
            {
              "type": "markdown",
              "source": "Canary status is read from releases. A canary that needs a different chain is a second route with the same host and `Header('x-canary','1')` (doc 22 §5.4)."
            }
          ]
        }
      }
    ],
    "cliCommands": [
      {
        "name": "canary-status",
        "summary": "Show recent canary/rollout releases for a service.",
        "args": [
          { "name": "service-id", "required": true }
        ],
        "procedure": "releases.list"
      }
    ]
  }
}
```

`runs.class: 'declarative'` means no code and no convergence beyond the manifest. The panel is data:
a set of blocks over BFF procedures the platform already exposes and gates. It cannot ship React,
an iframe, or a fetch.

### 5.2 The generic renderer contract

`panelViewSchema` (23 §3.1) has exactly three block types:

| Block | Renderer | Input |
|---|---|---|
| `table` | `DataTable` from `@deployer/ui/dashboard/data/data-table.tsx` inside `PageFrame` (`.../layout/page-frame.tsx`) | the named BFF procedure's list shape; `releases.list` returns `items` + `total` |
| `stats` | the dashboard's stat tiles over the named procedure | dotted paths (`totals.releases`, `totals.successRate`) |
| `markdown` | text only, no raw HTML | the `source` string |

The route is `apps/dashboard/src/app/(app)/extensions/[extensionId]/[panelId]/page.tsx`
(23 §8.1). It:

1. resolves the panel from `extensions.contributions` (never from a hardcoded component map);
2. checks `panel.capability` against the caller's grants from `access.overview`; absent capability ⇒
   the panel is **absent**, not disabled;
3. calls the BFF procedure named by each block with only a whitelisted `serviceId` query parameter;
4. renders the blocks in order; a failed block shows "not checked" and names the block, the same
   rule as every other dashboard read;
5. never executes extension-authored code. There is no iframe in Phase 1–2 (23 §5.4).

The markdown block is escaped text; a `<script>` in `source` renders as text. That is deliberate:
the panel is an authoring surface for the platform, not for a browser.

### 5.3 CLI contribution

The CLI stays a plain API client (`apps/cli/src/api.ts`). At startup it reads
`extensions.contributions` for the caller and registers a thin commander command for each entry:

```ts
// apps/cli/src/main.ts (target shape)
for (const command of contributions.cliCommands) {
    if (!servedProcedures.has(command.procedure)) continue
    program
        .command(`${command.name} [args...]`)
        .description(command.summary)
        .action(async (args) => {
            const input = mapArgs(command.args, args) // by name, validated against the procedure schema
            console.log(await callProcedure(command.procedure, input))
        })
}
```

If `releases.list` is not in the served catalog, `canary-status` is not registered. A manifest
cannot name an API path that does not exist. CLI argument names are kebab-case (the manifest grammar
is lowercase); the CLI maps them to the procedure's input field by the served schema, so
`service-id` becomes `serviceId`. A name with no counterpart is a manifest error and the command is
not registered.

### 5.4 Install flow and permissions

| Step | Caller must hold |
|---|---|
| install | `settings:manage` + `deployment:read` + `service:read` |
| enable | `settings:manage` |
| see the panel | `deployment:read` (capability) |
| run `deployer canary-status` | `deployment:read` (the procedure still checks it server-side) |
| disable | `settings:manage` |

A caller without `deployment:read` sees no nav entry and no panel; the API refuses the procedure
independently. The panel is not a second gate and cannot widen a grant.

### 5.5 Validation errors

| Condition | Refusal |
|---|---|
| `route` does not start with `/` or collides with a core path | `ExtensionRefused{reason:'schema'}` (route grammar) / the resolver refuses the collision (23 §8.1) |
| `view.blocks[].type` not `table`/`stats`/`markdown` | `ExtensionRefused{reason:'schema'}` |
| a procedure name not in the served BFF catalog | `ExtensionRefused{reason:'unknown-procedure'}` |
| `capability` is not a real permission | `ExtensionRefused{reason:'unknown-permission'}` |
| a block tries `iframe`, `html`, `script`, or `component` | schema refusal; the field does not exist |
| a stats key not present in the procedure output | the block renders "not checked" naming the key; never a fabricated zero |
| `cliCommands[].procedure` absent from the served catalog | the command is not registered; no error at boot |
| `cliCommands[].args[].name` has no counterpart in the procedure input | manifest lint error; command not registered |

"Not checked" is a first-class state (the release contracts already model it); a panel must not turn
an unreadable source into a green zero.

### 5.6 Disabled / degraded presentation

- The panel route 404s and the nav entry is absent while disabled; the install detail page lists
  the panel as a contribution with state `disabled`.
- A caller lacking `deployment:read` also sees no panel; the API returns the existing permission
  denial, not a panel-specific error.
- The CLI omits `canary-status` from `--help` while disabled; invoking it is the CLI's unknown-command
  error, not a stale success. A caller without the permission gets the procedure's denial instead.
- There is no convergence health for a declarative panel (nothing runs on a node); the install's
  health page shows "declarative: no node convergence" rather than a green dot from nowhere.
- Attention: none for a healthy declarative install; a manifest whose procedure vanished is a
  degraded contribution and gets one `'extension'` row.

### 5.7 Code seam

| Concern | File |
|---|---|
| panel/CLI contribution schema | `packages/extensions/src/manifest.ts` (`panelViewSchema`, `cliCommands`) |
| served contribution catalog | `extensions.contributions` (fleet → BFF; 23 §7.3) |
| generic panel route | `apps/dashboard/src/app/(app)/extensions/[extensionId]/[panelId]/page.tsx` |
| table primitive | `packages/ui/src/dashboard/data/data-table.tsx` |
| page frame | `packages/ui/src/dashboard/layout/page-frame.tsx` |
| nav entry (only `/settings/extensions`) | `apps/dashboard/src/lib/nav/nav.ts` (`ADMIN`) |
| CLI registration | `apps/cli/src/main.ts`, `apps/cli/src/commands.ts` |
| CLI transport | `apps/cli/src/api.ts` |
| procedures the panel reads | `packages/contracts/bff/modules/releases/releases.ts` (`releases.list`, `releases.insights`) |

### 5.8 Acceptance test

`qa/cases/extensions.mjs` (registered in `qa/cases.mjs`):

1. install `deployer.canary-panel`, open
   `/extensions/deployer.canary-panel/canary?serviceId={{serviceId}}`;
2. `apiGet('/releases?serviceId={{serviceId}}')` and
   `apiGet('/releases/insights')`; assert the table rows and stat tiles match the page (no
   client-side recomputation);
3. remove `deployment:read` from the caller; assert the panel is absent from nav and the page, and
   the API returns the permission denial;
4. `deployer canary-status {{serviceId}}` prints the same rows and exits `0`;
5. a manifest that names a non-served procedure is refused at install; a CLI command naming one is
   not registered;
6. a markdown block containing `<script>alert(1)</script>` renders as text and no script executes
   (no iframe, no `dangerouslySetInnerHTML`).

---

## 6. Manifest anti-patterns — what an extension must not be able to declare

The rule behind every row: **kinds are core; contributions are data; absence is a typed error**
(23 §2). An extension adds a member to an existing vocabulary; it never widens the vocabulary, the
trust boundary, or the platform's authority.

| Cannot declare | What refuses it | Why |
|---|---|---|
| `access.permissions: ["db:write"]` or any string outside `PERMISSIONS` | `isPermission()` at install → `ExtensionRefused{reason:'unknown-permission'}` | there is no second permission language; the installer must already hold every declared permission |
| a wider `access` block on upgrade | approval flow; `approveEscalation` without a fresh approval is refused | permission escalation is an explicit operator decision, not a version bump |
| `database`, `connectionString`, `sql`, `query` | no such field in `extensionManifestV1`; unknown keys are schema errors | an extension never receives a DB handle; `in-process` gets only its port, `worker` has no DB |
| `dockerSocket`, `mounts`, `volumes`, `privileged`, `capabilitiesAdd` | no such field; Phase 2 worker is `--read-only`, tmpfs workdir, no host mounts, no Docker socket | the Docker socket is ambient authority over every workload |
| `config.serverUrl: "http://169.254.169.254/latest/meta-data"` or any host outside `access.egress` | `egress-not-declared` at install/configure; `ssrf.ts` at send time; redirects refused | an outbound URL chosen by an operator is the classic SSRF shape; the allowlist is the boundary |
| `access.egress: ["*"]` or `["**.example.com"]` | `egress-too-wide`; the regex allows at most one label of wildcard | a wildcard wider than one label is the whole internet with extra steps |
| a contribution id colliding with a core one (e.g. `dockerfile`, `webhook`, `headers`) | core wins; the loser is reported in `extensions.contributions.shadowed` with both ids | a silent override is how a platform loses an auth check without a diff |
| a new `kind`, a new `section`, a new `SettingControl`, a new `panelView` block | the enums and the zod schema are closed | a new kind is a core release with tests on both sides, not a manifest edit |
| `config.fields[].binding`, `defaultFrom`, `appliesTo`, `appliesWhen`, `requires`, `mode`, `secret` | the subset schema has no such members | an extension never writes a service setting and never sees the tree |
| `runs.class: "worker"` with `image: "ghcr.io/acme/ext:latest"` | `payload` (digest-pinned required) | a tag is mutable; a converged node must run the exact digest it verified |
| a worker `command` that mounts `/var/run/docker.sock` or the host root | the worker spec has no host mounts; the overlay ACL enforces `access.egress` | a container is not a sandbox if it can reach the host |
| `runs.class: "worker"` contributing `middleware-kind` or `settings-field-kind` | refused by the Phase 2 class rules (23 §5.4) | those execute in core request paths and cannot be isolated |
| a `traefikKey` not on `kinds/traefik-v3.6.keys.ts` (e.g. `ipWhiteList`) | registration refuses the kind | a key the runtime cannot enforce must never reach a published document |
| a panel `view` with `iframe`, `html`, `script`, or `component` | schema refusal; Phase 3 iframes are a separate, sandboxed contract | no extension code in the dashboard process, ever |
| a panel `route: "/"` or `/settings` | route grammar + collision check | an extension panel may live under `/extensions`, never at the root |
| a CLI command whose `procedure` is not in the served catalog | not registered; the command never appears | a manifest cannot name an API path that does not exist |
| a secret value read back through any procedure | no such procedure; reads return `{ configured, maskedHint }` | the value is a credential; the UI only needs to know it exists |
| a non-`deployer` publisher with `in-process` | `third-party-not-allowed` | Phase 1 has no isolation for in-process code; the refusal is a code path, not a policy flag |
| a notification channel kind with no adapter | honest `failed` delivery naming the extension; never a silent skip | absence is a typed error, and the ledger says why |

The final invariant is the one to test in review: **if a contribution is missing, the operation
fails with the extension's name.** It never falls back to another builder, another channel, another
middleware, or an empty default. That is what makes a disabled extension safe to leave installed.
