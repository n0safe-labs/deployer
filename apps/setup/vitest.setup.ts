/**
 * Test-environment setup for the setup app.
 *
 * Runs BEFORE any module is imported, so the env schema sees these values when
 * it parses `process.env` at load.
 */
import 'reflect-metadata'

process.env.NODE_ENV = 'test'
