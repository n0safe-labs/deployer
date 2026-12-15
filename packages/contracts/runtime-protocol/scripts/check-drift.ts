import { checkDrift, formatDriftIssues } from '../src/drift'

const result = await checkDrift()
if (result.ok) {
    process.stdout.write('Protocol artifacts are in sync with source.\n')
} else {
    process.stderr.write(
        `Protocol drift detected (${String(result.issues.length)} issue(s)):\n${formatDriftIssues(result.issues)}\n`
    )
    process.exitCode = 1
}
