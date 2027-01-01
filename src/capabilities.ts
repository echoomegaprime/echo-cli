/**
 * Echo CLI capabilities — one SDK row for every action that `echo serve` offers.
 * The rows are only made here; nothing is registered and no request is sent.
 */
import { resolveUrl } from './client.js';
import { DEFAULT_TIME_LIMIT, servedActions, type JsonSchema } from './service.js';

export interface CapabilityRow {
  readonly id: string;
  readonly handler_kind: 'http';
  readonly target: string;
  readonly method: 'POST';
  readonly args_mode: 'json_body';
  readonly input_schema: JsonSchema;
  readonly output_schema: JsonSchema;
  readonly required_scope: 'tier:0';
  readonly danger_tier: 0;
  readonly timeout_ms: number;
  readonly health_status: 'unknown';
}

/** The checked base address. The error never repeats it, because it can hold a credential. */
function parseBaseUrl(baseUrl: string): string {
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined;
  // The text is searched for ? and # because URL hides an empty query or fragment.
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || /[?#]/.test(baseUrl)) {
    throw new Error(
      'The base URL must be an http or https address without user, password, query or fragment',
    );
  }
  url.pathname = url.pathname.replace(/\/+/g, '/');
  return url.href;
}

/** One row per served action. It throws when the base address is bad. */
export function capabilityRows(baseUrl: string): CapabilityRow[] {
  const base = parseBaseUrl(baseUrl);
  return servedActions().map(({ id, input, data }): CapabilityRow => ({
    id,
    handler_kind: 'http',
    target: resolveUrl(`/v1/actions/${id}`, base).href,
    method: 'POST',
    args_mode: 'json_body',
    input_schema: {
      type: 'object',
      properties: Object.fromEntries(input.map(field => [field.name, field.schema])),
      required: input.filter(field => field.required).map(field => field.name),
      additionalProperties: false,
    },
    output_schema: {
      type: 'object',
      properties: { ok: { const: true }, action: { const: id }, data },
      required: ['ok', 'action', 'data'],
      additionalProperties: false,
    },
    required_scope: 'tier:0',
    danger_tier: 0,
    timeout_ms: DEFAULT_TIME_LIMIT,
    health_status: 'unknown',
  }));
}
