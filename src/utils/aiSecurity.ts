/**
 * Strict endpoint URL allowlist for Kairo Core Hybrid AI.
 * - CLOUD endpoints: HTTPS only, non-loopback, no credentials embedded in URL.
 * - LOCAL endpoints: HTTP or HTTPS strictly limited to loopback (`127.0.0.1` or `localhost`).
 * Rejects cleartext external HTTP, LAN IPs, file://, javascript:, and malformed URLs.
 */

export type AiEndpointKind = 'CLOUD' | 'LOCAL';

export interface EndpointValidationResult {
  ok: boolean;
  normalizedUrl?: string;
  reason?: string;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isAllowedAiEndpointUrl(
  rawUrl: string,
  kind: AiEndpointKind
): EndpointValidationResult {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'URL ว่างเปล่า' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'รูปแบบ URL ไม่ถูกต้อง' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'ไม่อนุญาตให้ฝัง username/password ใน URL' };
  }

  const proto = parsed.protocol.toLowerCase();
  const host = parsed.hostname.toLowerCase();

  if (kind === 'LOCAL') {
    if (proto !== 'http:' && proto !== 'https:') {
      return { ok: false, reason: 'Local LLM รองรับเฉพาะ http:// หรือ https:// บนเครื่องนี้เท่านั้น' };
    }
    if (!LOOPBACK_HOSTS.has(host)) {
      return {
        ok: false,
        reason: 'เพื่อความปลอดภัย Local LLM อนุญาตเฉพาะ localhost หรือ 127.0.0.1 เท่านั้น',
      };
    }
    return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
  }

  // CLOUD: reject loopback, unspecified, RFC1918, CGNAT, link-local, and IPv6 private/ULA/mapped hosts
  if (proto !== 'https:') {
    return { ok: false, reason: 'Cloud AI API ต้องใช้ https:// เท่านั้น' };
  }
  const bareHost = host.replace(/^\[|\]$/g, '');
  const isPrivateOrReserved =
    LOOPBACK_HOSTS.has(host) ||
    bareHost === '::' ||
    bareHost === '::1' ||
    /^0\./.test(bareHost) ||
    /^127\./.test(bareHost) ||
    /^10\./.test(bareHost) ||
    /^192\.168\./.test(bareHost) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(bareHost) ||
    /^169\.254\./.test(bareHost) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(bareHost) ||
    /^(?:fc|fd)[0-9a-f]{2}:/i.test(bareHost) ||
    /^fe[89ab][0-9a-f]:/i.test(bareHost) ||
    /^::ffff:/i.test(bareHost);
  if (isPrivateOrReserved) {
    return { ok: false, reason: 'Cloud AI API ไม่สามารถชี้ไปยังเครือข่ายภายในได้' };
  }

  return { ok: true, normalizedUrl: parsed.toString().replace(/\/+$/, '') };
}
