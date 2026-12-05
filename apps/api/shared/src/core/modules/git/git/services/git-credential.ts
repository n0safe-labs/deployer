/**
 * The credential a clone runs with (DEPLOY-028).
 *
 * A secret resolved server-side must not reach three places: the repository URL (`git` stores it in
 * `.git/config` and prints it in errors), the argv (process args are world-readable) and a log line.
 * It therefore travels in the CHILD PROCESS ENVIRONMENT only:
 *
 * - a GitHub App installation token or a PAT becomes an `http.extraHeader` config pair, injected with
 *   git's `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_n` / `GIT_CONFIG_VALUE_n` (git >= 2.31) so the value is
 *   never an argument;
 * - a deploy key becomes `GIT_SSH_COMMAND` pointing at the operator-provisioned key file.
 */

export type GitCredential =
    | {
          readonly kind: 'token'
          readonly token: string
          /**
           * The Basic-auth username. GitHub accepts any username with a token;
           * Gitea authenticates a real login, or its documented `oauth2`
           * convention for a token-only setup.
           */
          readonly username?: string
      }
    | { readonly kind: 'sshKey'; readonly privateKeyPath: string }

/** `AUTHORIZATION: basic …` for a token; the username defaults to GitHub's accepted placeholder. */
function basicAuthValue(token: string, username = 'x-access-token'): string {
    return `AUTHORIZATION: basic ${Buffer.from(
        `${username}:${token}`
    ).toString('base64')}`
}

/** The environment that authorises a git child process; empty for an anonymous clone. */
export function gitCredentialEnv(
    credential: GitCredential | undefined
): Record<string, string> {
    if (credential === undefined) {
        return {}
    }
    if (credential.kind === 'sshKey') {
        return {
            GIT_SSH_COMMAND: `ssh -i ${credential.privateKeyPath} -o IdentitiesOnly=yes`,
        }
    }
    return {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.extraHeader',
        GIT_CONFIG_VALUE_0: basicAuthValue(
            credential.token,
            credential.username
        ),
    }
}

/** `text` with the credential removed, for a log line or an error cause. A key PATH is not a secret. */
export function redactCredential(
    text: string,
    credential: GitCredential | undefined
): string {
    if (credential === undefined || credential.kind === 'sshKey') {
        return text
    }
    return text
        .split(credential.token)
        .join('[REDACTED]')
        .split(basicAuthValue(credential.token, credential.username))
        .join('[REDACTED]')
}
