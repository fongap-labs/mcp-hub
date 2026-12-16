/** Credential-shaped text is replaced before anything leaves the Worker:
 *  tool results, error messages and structured logs all pass through here. */
const PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  [/\bgithub_pat_[A-Za-z0-9_]{15,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\bghs_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_GITHUB_TOKEN]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED_AWS_KEY]'],
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, '[REDACTED_GOOGLE_KEY]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_SLACK_TOKEN]'],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, '[REDACTED_PAYMENT_KEY]'],
  [/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_API_KEY]'],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, '[REDACTED_NPM_TOKEN]'],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_GITLAB_TOKEN]'],
  [/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]'],
  [/(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, '$1[REDACTED]'],
  [/(authorization\s*[:=]\s*)[^\s,;"']+/gi, '$1[REDACTED]'],
  [/((?:set-)?cookie\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]'],
  [/((?:api[_-]?key|client[_-]?secret|refresh[_-]?token|access[_-]?token|token|secret|password|passwd)["']?\s*[=:]\s*["']?)[^\s&,"'}]{8,}/gi, '$1[REDACTED]'],
];

export function redact(s: unknown): string {
  let value = String(s);
  for (const [pattern, replacement] of PATTERNS) value = value.replace(pattern, replacement);
  return value;
}
