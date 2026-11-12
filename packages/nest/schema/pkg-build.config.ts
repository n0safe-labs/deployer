import { build } from '@n0safe-labs/pkg-build/config'

/** Build configuration for `@deployer/nest-schema`. */
export default build({
    target: 'node',
    root: 'src',
    copy: [
        {
            from: 'migrations',
            to: 'dist/migrations',
        },
    ],
})
