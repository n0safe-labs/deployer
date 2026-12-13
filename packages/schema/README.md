# @deployer/schema

Drizzle table definitions for the local (SQLite) and global (Postgres)
databases, plus the custom column codecs the app configures at boot:
`encryptedText` / `encryptedJson` (encrypt-at-rest) and
`traefikConfigBuilder`. Migrations live in `migrations/global` and
`migrations/local`; the Drizzle configs (`drizzle.config.ts`,
`drizzle.config.local.ts`) live here too.

This package is **framework-free**: it has no Nest (or any web-framework)
dependency. Table shapes, relations, enums and the column codecs are pure
schema — no queries, no services, no boot logic. Behaviour the schema needs
(encryption keys, the sealer, the traefik builder, error logging) is supplied
by the consuming app at boot through the deferred codec registry.

## Consumers

Import the database you mean through its subpath — `local` and `global` both
define some same-named tables, so the bare barrel exports codecs only:

- `@deployer/schema/global/...` — Postgres tables (e.g. `@deployer/schema/global/catalog`)
- `@deployer/schema/local/...` — per-node SQLite tables
- `@deployer/schema/codecs/codec-registry` — the codec registry (also re-exported from the root)

## Configuring codecs (including the logger port)

Call `configureSchemaCodecs` once at boot, before the first query. Any subset
may be supplied; codec failures are reported through the optional `logger`
port (`SchemaCodecLogger`), which defaults to `console.error`:

```ts
import { configureSchemaCodecs } from '@deployer/schema'

configureSchemaCodecs({
    encryption: { resolveKey: () => keyFromAppConfig },
    sealing: appSealer, // seal(plaintext) / open(stored)
    traefik: appTraefikCodec, // load(value) / empty() / build(builder)
    logger: {
        error: (message, meta) => appLogger.error(message, meta),
    },
})
```

Using a codec before it is configured fails loudly with
`SCHEMA_CODEC_NOT_CONFIGURED`, naming the call to add.
