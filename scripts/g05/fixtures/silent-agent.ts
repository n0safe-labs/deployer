#!/usr/bin/env bun
// Never prints READY; used to prove the harness timeout is bounded.
process.stdin.resume()
setTimeout(() => process.exit(0), 5_000)
