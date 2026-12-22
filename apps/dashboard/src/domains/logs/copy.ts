/**
 * Visible copy for the `/logs` live tail. Kept in the domain so every JSX string
 * is rendered as an expression and the literal scan can see it in one place.
 */
export const LOG_TAIL_COPY = {
    title: 'Live tail',
    description:
        'Follows new persisted lines after the loaded scrollback. Pause catches up to the newest persisted line and stops following.',
    follow: 'Follow live tail',
    pause: 'Pause live tail',
    reconnect: 'Reconnect',
    bannerPrefix: 'Reconnect to the live tail from the last line.',
    stoppedPrefix: 'The live tail stopped:',
    pausedNote: 'Paused — catching up to the newest persisted line.',
    caughtUpNote: 'Catch-up finished at the newest persisted line.',
    endedNote: 'The live stream ended. Reconnect to resume from the last line.',
    followHint:
        'Following appends new lines from the runtime; nothing is polled.',
} as const
