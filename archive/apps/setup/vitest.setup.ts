/**
 * Test-environment setup for the setup app.
 *
 * Runs BEFORE any module is imported, so the env schema sees these values when
 * it parses `process.env` at load.
 */
import 'reflect-metadata'

process.env.NODE_ENV = 'test'
// Required, with no defaults, by `setupEnvSchema`: the module graph spec loads
// `EnvModule`, which validates them. Test values, not fallbacks — the app itself
// still refuses to boot without them.
process.env.ORCHESTRATOR_URL ??= 'http://127.0.0.1:3100'
process.env.APP_PORT ??= '3016'
process.env.SETUP_API_URL ??= 'http://127.0.0.1:3005'
