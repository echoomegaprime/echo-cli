/**
 * Echo CLI action manifest — every command of the programs `echo` and `echo-code`.
 * Written out by hand on purpose: tests/cli-manifest.test.ts compares it with the registered commands.
 */

export interface CliAction {
  readonly id: string;
  readonly program: 'echo' | 'echo-code';
  /** The command path without arguments, words separated by one space. */
  readonly command: string;
  /** The same text the command is registered with in commander. */
  readonly description: string;
  /** `write` when the command is meant to change settings, files, sessions or a service. */
  readonly access: 'read' | 'write';
  /**
   * `service` when an Echo service answers, and also for the commands that belong to the
   * `echo serve` service; `local` when any other work is done on this computer.
   */
  readonly runs: 'local' | 'service';
  readonly risk: 'low' | 'medium' | 'high';
}

export interface CliManifest {
  readonly manifestVersion: string;
  readonly actions: readonly CliAction[];
}

export const CLI_MANIFEST: CliManifest = {
  manifestVersion: '1.0.0',
  actions: [
    // ─── echo ──────────────────────────────────────────────────────────
    {
      id: 'echo.cli.config.set', program: 'echo', command: 'config set',
      description: 'Set a config value (apiKey, gatewayUrl, defaultDomain, outputFormat)',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.config.get', program: 'echo', command: 'config get',
      description: 'Get config value(s); the API key is always shown masked',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.config.path', program: 'echo', command: 'config path',
      description: 'Show config file path',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.init', program: 'echo', command: 'init',
      description: 'Initialize Echo CLI with your API key',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.status', program: 'echo', command: 'status',
      description: 'Show system health and connectivity',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.doctor', program: 'echo', command: 'doctor',
      description: 'Diagnose connectivity and configuration issues',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.engine.query', program: 'echo', command: 'engine query',
      description: 'Ask a question — routed to the best engine',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.engine.list', program: 'echo', command: 'engine list',
      description: 'List available engine domains',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.engine.search', program: 'echo', command: 'engine search',
      description: 'Search engines by keyword',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.engine.info', program: 'echo', command: 'engine info',
      description: 'Get engine details by ID',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.engine.status', program: 'echo', command: 'engine status',
      description: 'Engine runtime health and stats',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.knowledge.search', program: 'echo', command: 'knowledge search',
      description: 'Search knowledge base',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.knowledge.categories', program: 'echo', command: 'knowledge categories',
      description: 'List knowledge categories',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.brain.search', program: 'echo', command: 'brain search',
      description: 'Search brain memories',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.brain.store', program: 'echo', command: 'brain store',
      description: 'Store a memory in the Shared Brain',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.brain.recall', program: 'echo', command: 'brain recall',
      description: 'Recall a specific memory by key',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.brain.stats', program: 'echo', command: 'brain stats',
      description: 'Brain storage statistics',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.doctrine.generate', program: 'echo', command: 'doctrine generate',
      description: 'Generate a doctrine block for a domain/topic',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.doctrine.list', program: 'echo', command: 'doctrine list',
      description: 'List generated doctrines',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.doctrine.providers', program: 'echo', command: 'doctrine providers',
      description: 'List available LLM providers for doctrine generation',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.chat', program: 'echo', command: 'chat',
      description: 'Chat with Echo Prime AI (14 personalities)',
      access: 'read', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.search', program: 'echo', command: 'search',
      description: 'Unified search across engines, knowledge, and brain',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.tools.search', program: 'echo', command: 'tools search',
      description: 'Search for tools by keyword',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.tools.list', program: 'echo', command: 'tools list',
      description: 'List tools in a category',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.tools.chains', program: 'echo', command: 'tools chains',
      description: 'List recommended tool chains (multi-tool pipelines)',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.tools.recommend', program: 'echo', command: 'tools recommend',
      description: 'Get tool recommendations for a task',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.tools.stats', program: 'echo', command: 'tools stats',
      description: 'Tool usage statistics',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.bots.templates', program: 'echo', command: 'bots templates',
      description: 'List available bot templates',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.bots.deploy', program: 'echo', command: 'bots deploy',
      description: 'Deploy a bot from a template',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.bots.list', program: 'echo', command: 'bots list',
      description: 'List deployed bots',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.bots.logs', program: 'echo', command: 'bots logs',
      description: 'View bot deployment logs',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.scrapers.templates', program: 'echo', command: 'scrapers templates',
      description: 'List available scraper templates',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.scrapers.run', program: 'echo', command: 'scrapers run',
      description: 'Start a scrape job from a template',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.scrapers.jobs', program: 'echo', command: 'scrapers jobs',
      description: 'List scrape jobs',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.scrapers.results', program: 'echo', command: 'scrapers results',
      description: 'Get results for a scrape job',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.dashboard.usage', program: 'echo', command: 'dashboard usage',
      description: 'View API usage statistics',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.dashboard.tenants', program: 'echo', command: 'dashboard tenants',
      description: 'List tenant accounts',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.dashboard.audit', program: 'echo', command: 'dashboard audit',
      description: 'View audit log',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.auth.create-key', program: 'echo', command: 'auth create-key',
      description: 'Create a new API key',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.auth.list-keys', program: 'echo', command: 'auth list-keys',
      description: 'List all API keys for your tenant',
      access: 'read', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.worker.call', program: 'echo', command: 'worker call',
      description: 'Proxy a request to a Worker',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.worker.list', program: 'echo', command: 'worker list',
      description: 'List known Workers and their health',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.vault', program: 'echo', command: 'vault',
      description: 'Retrieve a credential from the vault',
      access: 'read', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.deploy', program: 'echo', command: 'deploy',
      description: 'Deploy a Worker to Cloudflare (wraps wrangler)',
      access: 'write', runs: 'local', risk: 'high',
    },
    {
      id: 'echo.cli.forge.create', program: 'echo', command: 'forge create',
      description: 'Trigger a forge build (type: engine, worker, bot, scraper)',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.forge.status', program: 'echo', command: 'forge status',
      description: 'Check forge build status',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.forge.list', program: 'echo', command: 'forge list',
      description: 'List recent forge builds',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.llm', program: 'echo', command: 'llm',
      description: 'Query an LLM through the gateway',
      access: 'read', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.agi.status', program: 'echo', command: 'agi status',
      description: 'Show AGI learning status and metrics',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.agi.history', program: 'echo', command: 'agi history',
      description: 'Show AGI learning history',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.compose.create', program: 'echo', command: 'compose create',
      description: 'Create a compound engine from multiple engines',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.compose.list', program: 'echo', command: 'compose list',
      description: 'List compound engines',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.compose.info', program: 'echo', command: 'compose info',
      description: 'Get details about a compound engine',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.webhooks.list', program: 'echo', command: 'webhooks list',
      description: 'List webhook subscriptions',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.webhooks.create', program: 'echo', command: 'webhooks create',
      description: 'Create a webhook subscription',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.webhooks.delete', program: 'echo', command: 'webhooks delete',
      description: 'Delete a webhook subscription',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.webhooks.test', program: 'echo', command: 'webhooks test',
      description: 'Send a test event to a webhook',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.signup', program: 'echo', command: 'signup',
      description: 'Create a free Echo SDK account and get your API key',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.login', program: 'echo', command: 'login',
      description: 'Set your API key (or run "echo signup" to create an account)',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.logout', program: 'echo', command: 'logout',
      description: 'Remove saved API key',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.plans', program: 'echo', command: 'plans',
      description: 'Show available SDK plans and pricing',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.upgrade', program: 'echo', command: 'upgrade',
      description: 'Upgrade your plan (opens browser for payment)',
      access: 'write', runs: 'service', risk: 'high',
    },
    {
      id: 'echo.cli.usage', program: 'echo', command: 'usage',
      description: 'Show your API usage stats',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.whoami', program: 'echo', command: 'whoami',
      description: 'Show your current identity and plan',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.manifest', program: 'echo', command: 'manifest',
      description: 'Print the manifest of every CLI action as JSON',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.capabilities', program: 'echo', command: 'capabilities',
      description: 'Print one SDK row with strict schemas for every action of echo serve as JSON',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.capabilities.check', program: 'echo', command: 'capabilities check',
      description: 'Call every action of echo serve, prove its refusals and print a JSON report',
      access: 'read', runs: 'service', risk: 'low',
    },
    {
      id: 'echo.cli.serve', program: 'echo', command: 'serve',
      description: 'Serve the read-only CLI actions to local programs on 127.0.0.1',
      access: 'read', runs: 'service', risk: 'low',
    },

    // ─── echo-code ─────────────────────────────────────────────────────
    {
      id: 'echo.cli.code.prime', program: 'echo-code', command: 'prime',
      description:
        'Open the local ECHO Prime interface with explicitly configured owner connections',
      access: 'write', runs: 'local', risk: 'high',
    },
    {
      id: 'echo.cli.code.integrations', program: 'echo-code', command: 'integrations',
      description: 'Show existing owner contracts and whether a shared broker is attached',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.run', program: 'echo-code', command: 'run',
      description: 'Run one bounded turn; read-only unless proposal mode is selected',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.code.chat', program: 'echo-code', command: 'chat',
      description:
        'Interactive local conversation; use /finisher for the Finisher, /exit to finish',
      access: 'write', runs: 'local', risk: 'high',
    },
    {
      id: 'echo.cli.code.memory.prepare', program: 'echo-code', command: 'memory prepare',
      description:
        'Persist a pending checkpoint locally; no upload or automatic transcript capture',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.code.memory.status', program: 'echo-code', command: 'memory status',
      description: 'Show durable checkpoint requests and receipt state',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.memory.sync', program: 'echo-code', command: 'memory sync',
      description:
        'Send an explicitly prepared checkpoint using an attached host broker and verify recall',
      access: 'write', runs: 'service', risk: 'medium',
    },
    {
      id: 'echo.cli.code.doctor', program: 'echo-code', command: 'doctor',
      description: 'Check local model inventory without generating or downloading a model',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.sessions', program: 'echo-code', command: 'sessions',
      description: 'List local session summaries',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.show', program: 'echo-code', command: 'show',
      description: 'Review transcript and complete before/after edits',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.review', program: 'echo-code', command: 'review',
      description: 'Display the complete original, proposed replacement and unified diff',
      access: 'read', runs: 'local', risk: 'low',
    },
    {
      id: 'echo.cli.code.reject', program: 'echo-code', command: 'reject',
      description: 'Reject a pending proposal without changing any source file',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.code.approve', program: 'echo-code', command: 'approve',
      description:
        'Apply one explicitly selected proposal if its original file is unchanged',
      access: 'write', runs: 'local', risk: 'high',
    },
    {
      id: 'echo.cli.code.revert', program: 'echo-code', command: 'revert',
      description: 'Restore the original file only if the applied edit is unchanged',
      access: 'write', runs: 'local', risk: 'high',
    },
    {
      id: 'echo.cli.code.recover', program: 'echo-code', command: 'recover',
      description:
        'Reconcile an interrupted session using its owner process and exact file hashes',
      access: 'write', runs: 'local', risk: 'medium',
    },
    {
      id: 'echo.cli.code.mcp', program: 'echo-code', command: 'mcp',
      description: 'Serve the bounded read-only workspace tools over MCP stdio',
      access: 'read', runs: 'local', risk: 'low',
    },
  ],
};
