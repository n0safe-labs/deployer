import { runConformanceCli } from '../src/cli'

process.exitCode = await runConformanceCli(process.argv.slice(2))
