import type { MailKind, MailMessage } from '../mail'

/**
 * Transactional auth mail, rendered once (`AUTH-015`).
 *
 * Better Auth owns the token and the link; this module only decides the words and the markup. Keeping it pure means the
 * exact message an operator's SMTP server relays is reviewable and testable, and the same template serves the direct
 * send (reset/verify) and the identity service's outbox (invitations).
 */

export type RenderedMail = {
    readonly subject: string
    readonly text: string
    readonly html: string
}

const escapeHtml = (value: string): string =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')

/** The shared frame: one column, one button, a plain-text alternative that never depends on the HTML. */
function frame(options: {
    readonly heading: string
    readonly body: readonly string[]
    readonly action?: { readonly label: string; readonly url: string }
    readonly footnote?: string
}): string {
    const paragraphs = options.body
        .map(
            (paragraph) =>
                `<p style="margin:0 0 16px 0;line-height:1.6;color:#334155">${escapeHtml(paragraph)}</p>`
        )
        .join('')
    const action =
        options.action === undefined
            ? ''
            : `<p style="margin:24px 0"><a href="${escapeHtml(options.action.url)}" style="display:inline-block;background:#0f172a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${escapeHtml(options.action.label)}</a></p>`
    const footnote =
        options.footnote === undefined
            ? ''
            : `<p style="margin:24px 0 0 0;font-size:12px;line-height:1.5;color:#64748b">${escapeHtml(options.footnote)}</p>`
    return `<!doctype html><html><body style="margin:0;background:#f8fafc;padding:32px 16px;font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;padding:32px"><h1 style="margin:0 0 24px 0;font-size:20px;color:#0f172a">${escapeHtml(options.heading)}</h1>${paragraphs}${action}${footnote}</div></body></html>`
}

/** An invitation carries the role it grants, so the recipient knows what they are accepting. */
export function renderInvitationEmail(input: {
    readonly url: string
    readonly role: string
    readonly invitedBy?: string | null
    readonly expiresAt: Date
}): RenderedMail {
    const inviter =
        input.invitedBy === null || input.invitedBy === undefined
            ? 'An administrator'
            : input.invitedBy
    const expiry = input.expiresAt.toISOString().replace('T', ' ').slice(0, 16)
    return {
        subject: 'You have been invited to Deployer',
        text: `${inviter} invited you to Deployer as ${input.role}.\n\nOpen this link to create your account:\n\n${input.url}\n\nThe link expires on ${expiry} UTC and can be used once. If you were not expecting this, ignore the message.`,
        html: frame({
            heading: 'You have been invited',
            body: [
                `${inviter} invited you to Deployer as ${input.role}.`,
                'Open the link below to create your account.',
            ],
            action: { label: 'Accept the invitation', url: input.url },
            footnote: `The link expires on ${expiry} UTC and can be used once. If you were not expecting this, ignore the message.`,
        }),
    }
}

export function renderPasswordResetEmail(input: {
    readonly url: string
}): RenderedMail {
    return {
        subject: 'Reset your Deployer password',
        text: `Someone asked to reset the password for this account.\n\n${input.url}\n\nIf it was not you, ignore this message; the link expires on its own.`,
        html: frame({
            heading: 'Reset your password',
            body: [
                'Someone asked to reset the password for this account.',
                'If that was you, choose a new password with the button below.',
            ],
            action: { label: 'Choose a new password', url: input.url },
            footnote:
                'If it was not you, ignore this message; the link expires on its own and your password stays unchanged.',
        }),
    }
}

export function renderVerifyEmail(input: {
    readonly url: string
}): RenderedMail {
    return {
        subject: 'Confirm your Deployer email',
        text: `Confirm this address for your Deployer account:\n\n${input.url}\n\nIf you did not ask for this, you can ignore the message.`,
        html: frame({
            heading: 'Confirm your email',
            body: [
                'Confirm this address for your Deployer account.',
                'The button below proves you can receive mail at this address.',
            ],
            action: { label: 'Confirm the address', url: input.url },
            footnote:
                'If you did not ask for this, you can ignore the message.',
        }),
    }
}

export function renderEmailChangeEmail(input: {
    readonly url: string
}): RenderedMail {
    return {
        subject: 'Confirm your new Deployer email',
        text: `Confirm this address for your account:\n\n${input.url}\n\nIf you did not ask for this, ignore the message.`,
        html: frame({
            heading: 'Confirm your new email',
            body: ['Confirm this address for your account.'],
            action: { label: 'Confirm the address', url: input.url },
            footnote:
                'If you did not ask for this, ignore the message and tell an administrator.',
        }),
    }
}

/** The warning the OLD address receives when a change starts; deliberately has no action button. */
export function renderEmailChangingEmail(input: {
    readonly newEmail: string
}): RenderedMail {
    return {
        subject: 'Your Deployer email is changing',
        text: `A change to ${input.newEmail} was requested. If it was not you, contact an administrator immediately.`,
        html: frame({
            heading: 'Your email is changing',
            body: [
                `A change to ${input.newEmail} was requested.`,
                'If it was not you, contact an administrator immediately.',
            ],
        }),
    }
}

/** Convert a rendered message to the sink's shape. */
export function asMailMessage(
    to: string,
    rendered: RenderedMail,
    kind: MailKind
): MailMessage {
    return {
        to,
        subject: rendered.subject,
        text: rendered.text,
        kind,
    }
}
