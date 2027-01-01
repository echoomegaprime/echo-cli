/**
 * Echo CLI Configuration — API keys, endpoints, defaults.
 * Stored via the `conf` package in config.json under the platform config directory for "echo-prime-nodejs".
 */
import Conf from 'conf';

/** The output formats the CLI can print; any other word is rejected. */
export const OUTPUT_FORMATS = ['json', 'table', 'text'] as const;

export interface EchoConfig {
  apiKey: string;
  gatewayUrl: string;
  defaultDomain: string;
  defaultPersonality: string;
  outputFormat: (typeof OUTPUT_FORMATS)[number];
  verbose: boolean;
}

const DEFAULT_CONFIG: EchoConfig = {
  apiKey: '',
  gatewayUrl: 'https://echo-sdk-gateway.bmcii1976.workers.dev',
  defaultDomain: 'general',
  defaultPersonality: 'echo_prime',
  outputFormat: 'text',
  verbose: false,
};

export const config = new Conf<EchoConfig>({
  projectName: 'echo-prime',
  defaults: DEFAULT_CONFIG,
});

export function getApiKey(cliKey?: string): string {
  if (cliKey) return cliKey;
  const envKey = process.env.ECHO_API_KEY;
  if (envKey) return envKey;
  const confKey = config.get('apiKey');
  if (confKey) return confKey;
  return '';
}

/** Settings whose values are credentials: never printed in full by `config get` or `config set`. */
const SECRET_CONFIG_KEYS: ReadonlySet<string> = new Set(['apiKey']);

function maskSecret(value: unknown): string {
  const text = typeof value === 'string' ? value : '';
  return text ? (text.length > 6 ? '***' + text.slice(-6) : '***') : '(not set)';
}

/** The value of one setting as it may be printed: credentials are always masked. */
export function configValueForDisplay(key: string, value: unknown): unknown {
  return SECRET_CONFIG_KEYS.has(key) ? maskSecret(value) : value;
}

/** A copy of the whole store that is safe to print: every credential masked. */
export function safeConfigStore<T extends object>(store: T): T {
  const shown = { ...store } as Record<string, unknown>;
  for (const key of SECRET_CONFIG_KEYS) {
    if (key in shown) shown[key] = maskSecret(shown[key]);
  }
  return shown as T;
}

/**
 * One setting as `config get <key>` prints it. It is read from the masked copy of the store,
 * so no lookup key, including an unexpected one, can return a credential in full.
 */
export function configEntryForDisplay<T extends object>(store: T, key: string): unknown {
  return (safeConfigStore(store) as Record<string, unknown>)[key];
}

export function getGatewayUrl(cliGateway?: string): string {
  return cliGateway || process.env.ECHO_GATEWAY_URL || config.get('gatewayUrl');
}

export function requireApiKey(): string {
  const key = getApiKey();
  if (!key) {
    console.error('No API key configured. Run: echo config set apiKey <your-key>');
    console.error('Or set ECHO_API_KEY environment variable.');
    process.exit(1);
  }
  return key;
}
