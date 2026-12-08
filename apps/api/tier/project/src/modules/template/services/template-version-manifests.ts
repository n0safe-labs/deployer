import type {
    TemplateRegistryTrustPolicy,
    TemplateVersionConfigChange,
    TemplateVersionConfigManifest,
} from '@deployer/project-contracts/modules/template/index'

/**
 * The built-in version manifests.
 *
 * ── WHAT A MANIFEST IS ──────────────────────────────────────────────────────
 * One step of a template's timeline: the config delta between two stored versions
 * and the migrations that carry an installation across it. The version view
 * returns these for the kind it is reading, and a registry manifest may ship its
 * own (`version.configManifest`), which is persisted on the row as
 * `metadata.versionManifest`.
 *
 * ── WHY THE FIELD CHANGES ARE HAND-WRITTEN ──────────────────────────────────
 * A transform's `diffTemplateConfig` is computed from one example config; a
 * manifest describes the SHAPE change for every template of that kind, so the
 * entries name the field, the old location and the migration id instead of a
 * concrete value. The values shown here are the catalogue defaults, which is what
 * the console compares against.
 */

function change(
    input: Omit<TemplateVersionConfigChange, 'migrationId'> & {
        readonly migrationId: string
    }
): TemplateVersionConfigChange {
    return input
}

const APP_PORT_MIGRATION = 'app-port-env-1.0.0-to-1.1.0'
const APP_MOUNT_MIGRATION = 'app-data-mount-1.1.0-to-2.0.0'
const DATABASE_HEALTHCHECK_MIGRATION = 'database-healthcheck-1.0.0-to-1.1.0'
const DATABASE_VOLUME_MIGRATION = 'database-volume-1.1.0-to-2.0.0'

const APP_PORT_MANIFEST: TemplateVersionConfigManifest = {
    id: 'app-port-1.0.0-to-1.1.0',
    kind: 'app',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    title: 'Typed container port',
    changelog:
        'The container port moves from env.PORT to the typed config.port field. The migrator renames the value, so an installed app keeps its port.',
    breaking: false,
    changes: [
        change({
            path: ['env', 'PORT'],
            key: 'PORT',
            change: 'removed',
            fieldKind: 'number',
            requiredBefore: false,
            requiredAfter: null,
            defaultBefore: null,
            defaultAfter: null,
            description:
                'env.PORT was the only way to declare the container port; config.port replaces it.',
            migrationId: APP_PORT_MIGRATION,
        }),
        change({
            path: ['port'],
            key: 'port',
            change: 'added',
            fieldKind: 'number',
            requiredBefore: null,
            requiredAfter: false,
            defaultBefore: null,
            defaultAfter: null,
            description:
                'The container port is a typed field the template version owns.',
            migrationId: APP_PORT_MIGRATION,
        }),
    ],
    migrations: [
        {
            id: APP_PORT_MIGRATION,
            title: 'Move an env-declared port into the typed port field',
            direction: 'up',
        },
    ],
}

const APP_DATA_MOUNT_MANIFEST: TemplateVersionConfigManifest = {
    id: 'app-data-mount-1.1.0-to-2.0.0',
    kind: 'app',
    fromVersion: '1.1.0',
    toVersion: '2.0.0',
    title: 'Typed data mounts',
    changelog:
        'A data directory is now a typed mount instead of an env value. The migrator moves env.DATA_DIR into config.mounts, so the volume survives the change.',
    breaking: false,
    changes: [
        change({
            path: ['env', 'DATA_DIR'],
            key: 'DATA_DIR',
            change: 'removed',
            fieldKind: 'text',
            requiredBefore: false,
            requiredAfter: null,
            defaultBefore: null,
            defaultAfter: null,
            description:
                'env.DATA_DIR described the persistent path but could not declare a volume.',
            migrationId: APP_MOUNT_MIGRATION,
        }),
        change({
            path: ['mounts'],
            key: 'mounts',
            change: 'added',
            fieldKind: 'text',
            requiredBefore: null,
            requiredAfter: false,
            defaultBefore: null,
            defaultAfter: null,
            description:
                'Mounts are typed settings: each names the volume, target path and read-only flag.',
            migrationId: APP_MOUNT_MIGRATION,
        }),
    ],
    migrations: [
        {
            id: APP_MOUNT_MIGRATION,
            title: 'Turn a data-directory env value into a typed mount',
            direction: 'up',
        },
    ],
}

const DATABASE_HEALTHCHECK_MANIFEST: TemplateVersionConfigManifest = {
    id: 'database-healthcheck-1.0.0-to-1.1.0',
    kind: 'database',
    fromVersion: '1.0.0',
    toVersion: '1.1.0',
    title: 'Engine healthcheck',
    changelog:
        'The engine healthcheck becomes part of the config. The migrator adds the default check for the declared engine when none was set.',
    breaking: false,
    changes: [
        change({
            path: ['healthcheckTest'],
            key: 'healthcheckTest',
            change: 'added',
            fieldKind: 'text',
            requiredBefore: null,
            requiredAfter: false,
            defaultBefore: null,
            defaultAfter: null,
            description:
                'Provisioning uses the healthcheck to prove the database runs; it defaults to the engine command.',
            migrationId: DATABASE_HEALTHCHECK_MIGRATION,
        }),
    ],
    migrations: [
        {
            id: DATABASE_HEALTHCHECK_MIGRATION,
            title: 'Add the engine healthcheck a database template needs',
            direction: 'up',
        },
    ],
}

const DATABASE_VOLUME_MANIFEST: TemplateVersionConfigManifest = {
    id: 'database-volume-1.1.0-to-2.0.0',
    kind: 'database',
    fromVersion: '1.1.0',
    toVersion: '2.0.0',
    title: 'Production volume size',
    changelog:
        'The baseline data volume grows from 1 GB to 5 GB. The migrator raises the declared size; a larger volume is left alone.',
    breaking: false,
    changes: [
        change({
            path: ['volumeSizeGb'],
            key: 'volumeSizeGb',
            change: 'changed',
            fieldKind: 'number',
            requiredBefore: false,
            requiredAfter: false,
            defaultBefore: '1',
            defaultAfter: '5',
            description:
                'The baseline persistent volume reserved for a managed database.',
            migrationId: DATABASE_VOLUME_MIGRATION,
        }),
    ],
    migrations: [
        {
            id: DATABASE_VOLUME_MIGRATION,
            title: 'Reserve a 5 GB production volume',
            direction: 'up',
        },
    ],
}

/** Every built-in manifest, one step of one kind's timeline. */
export const TEMPLATE_VERSION_MANIFESTS: readonly TemplateVersionConfigManifest[] =
    [
        APP_PORT_MANIFEST,
        APP_DATA_MOUNT_MANIFEST,
        DATABASE_HEALTHCHECK_MANIFEST,
        DATABASE_VOLUME_MANIFEST,
    ]

/**
 * What the registry screen states and the importer enforces. `note` is returned
 * verbatim so the console never invents a policy sentence.
 */
export const TEMPLATE_REGISTRY_TRUST_POLICY: TemplateRegistryTrustPolicy = {
    mode: 'trusted-only',
    allowUntrustedImport: false,
    note: 'Only manifests whose source declares trust "trusted" are imported. An untrusted source needs an explicit allowUntrusted opt-in on the request.',
}
