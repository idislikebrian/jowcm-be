/**
 * Application-level kill switch for optional outbound SMS confirmations.
 *
 * SMS is fail-closed: only the exact lowercase value "true" enables the feature.
 * This gate is independent of carrier/A2P/provider behavior. Existing consent and
 * suppression records remain readable and STOP/START handling remains available.
 */
export function isSmsActivationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SMS_CONFIRMATIONS_ENABLED === 'true';
}
