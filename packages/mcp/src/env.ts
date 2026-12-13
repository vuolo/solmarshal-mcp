/**
 * Reads a solmarshal setting. SOLMARSHAL_<NAME> wins. The legacy SOLHAUS_<NAME> spelling
 * from before the Dec 2026 rename is still read so existing hosts keep working.
 */
export function envSetting(name: string, env: Record<string, string | undefined> = process.env): string | undefined {
  return env[`SOLMARSHAL_${name}`] ?? env[`SOLHAUS_${name}`];
}
