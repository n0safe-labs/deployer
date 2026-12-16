#!/usr/bin/env bun
import { main } from './protocol-coverage.ts'

process.exitCode = await main(process.argv.slice(2))
