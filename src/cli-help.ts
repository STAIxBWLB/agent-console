import { DEFAULT_INDEX } from "./install.ts";

export interface HelpFlag { name: string; description: string; value?: string }
export interface HelpCommand { summary: string; usage: string; description: string; flags: HelpFlag[]; examples: string[]; details: string[] }
const flag = (name: string, description: string, value?: string): HelpFlag => ({ name, description, ...(value ? { value } : {}) });
const json = flag('--json', 'Print the result as JSON');
const serveFlags = [flag('--host', 'Bind to a specific host', 'HOST'), flag('--port', 'Bind to a port', 'PORT'), flag('--origin', 'Allow an exact browser origin; repeatable', 'URL'), flag('--read-only', 'Refuse mutating console actions'), flag('--audit-view', 'Allow verified person sessions to view principal audit records')];
export const HELP: Record<string, HelpCommand> = {
  ui: { summary: 'Open a local console with a one-time link', usage: 'acon ui [--no-open] [--json]', description: 'Start a local console on 127.0.0.1 with a one-time link.', flags: [flag('--no-open', 'Print the link without opening a browser'), json], examples: ['acon ui --no-open'], details: ['The server exits 5 minutes after the last request.', 'AGENTHUB_HOME defaults to ~/.agenthub and contains console plugins.'] },
  tui: {
    summary: 'Open Fleet in the terminal',
    usage: 'acon tui [--read-only] [--json]',
    description: 'Monitor registered projects and direct individual agents.',
    flags: [flag('--read-only', 'Turn off actions'), json],
    examples: ['acon tui', 'acon tui --read-only', 'acon tui --json'],
    details: ['Uses the local Hub plugin. Check registration with acon plugins.',
      'Use / to search, f to filter, Enter for detail, ? for help and q to quit.',
      'Piped input or output and --json print one snapshot and exit.',
      'ACON_READ_ONLY=1 disables actions.'],
  },
  serve: { summary: 'Run an authenticated resident console', usage: 'acon serve [--host <host>] [--port <port>] [--origin <url>]... [--read-only] [--audit-view] [--json]', description: 'Run a resident console with Access or bearer authentication.', flags: [...serveFlags, json], examples: ['acon serve --host 127.0.0.1'], details: ['The server stays up until stopped. Authentication is required off loopback.', 'Set ACON_ACCESS_TEAM and ACON_ACCESS_AUD for Cloudflare Access, or ACON_TOKEN_FILE for bearer authentication.', 'The default host is 127.0.0.1 and port is 8787. ACON_PORT sets the port; ACON_ORIGINS supplies allowed origins.', 'ACON_READ_ONLY=1 or --read-only refuses console actions and writable principal tools; declared readOnly principal tools, snapshots, search and assets remain available.', 'ACON_AUDIT_VIEW=1 or --audit-view enables read-only Audit for verified person sessions on an authenticated node.', 'AGENTHUB_HOME defaults to ~/.agenthub and contains console plugins.'] },
  build: { summary: 'Build a static multi-node shell', usage: 'acon build --static --nodes <list> [--out <dir>]', description: 'Write a credential-free static multi-node shell.', flags: [flag('--static', 'Build the static shell'), flag('--nodes', 'Set exact node origins', 'LIST'), flag('--out', 'Set the output directory', 'DIR')], examples: ['acon build --static --nodes desk=https://node.example.com'], details: ['The --nodes list uses id=https://origin pairs, separated by commas for multiple nodes.', 'The output contains no credentials or plugin data. The default output directory is dist.'] },
  token: { summary: 'Create a bearer token file', usage: 'acon token new [--file <path>] [--force]', description: 'Write a private bearer token file and print its path.', flags: [flag('--file', 'Set the token file', 'PATH'), flag('--force', 'Replace an existing token')], examples: ['acon token new'], details: ['The default is $AGENTHUB_HOME/console/token; AGENTHUB_HOME defaults to ~/.agenthub.', 'The token file is created with mode 0600.'] },
  setup: { summary: 'Prepare or install a LaunchAgent', usage: 'acon setup launchd [--label <id>] [--apply] [--host <host>] [--port <port>] [--origin <url>]... [--read-only] [--audit-view]', description: 'Print or install a LaunchAgent for acon serve.', flags: [flag('--label', 'Set the LaunchAgent label', 'ID'), flag('--apply', 'Install and load the agent'), ...serveFlags], examples: ['acon setup launchd'], details: ['The default label is acon.serve. Without --apply, print the plist.', 'The agent passes AGENTHUB_HOME, ACON_ACCESS_TEAM, ACON_ACCESS_AUD, ACON_TOKEN_FILE, ACON_ORIGINS, ACON_READ_ONLY and ACON_PORT to serve.', 'ACON_AUDIT_VIEW=1 and --audit-view both add the --audit-view argument. The environment value is not stored in the plist.'] },
  plugins: { summary: 'List registered plugins', usage: 'acon plugins [--json]', description: 'List registered plugins and check module hashes.', flags: [json], examples: ['acon plugins'], details: ['Plugins register under $AGENTHUB_HOME/console/plugins; AGENTHUB_HOME defaults to ~/.agenthub.'] },
  tracker: {
    summary: 'List and manage cross-repository development work',
    usage: 'acon tracker setup | list | add URL | move URL STATUS | remove URL | import OWNER/NUMBER | refresh [URL]',
    description: 'Track issues and pull requests in the local Dev Tracker board.',
    flags: [flag('--apply', 'Save setup, import, refresh or remove changes after preview'),
      flag('--title', 'Add locally without contacting GitHub', 'TEXT'), flag('--repo', 'List a single repository', 'OWNER/REPO'),
      flag('--status', 'List Todo, In Progress or Done', 'STATUS'), flag('--query', 'Search tracked items', 'TEXT'), json],
    examples: ['acon tracker setup', 'acon tracker list --status Todo', 'acon tracker import example/1', 'acon tracker refresh'],
    details: ['Use a github.com issue or pull request URL. Quote "In Progress".',
      'Add and move write locally. Setup, import, refresh and remove preview by default.',
      'Import reads a user project. Refresh reads the tracked issues and PRs.',
      'Only the CLI reads GitHub, using gh. No command writes to GitHub.'],
  },
  principal: { summary: 'List or enable and disable principals', usage: 'acon principal list [--json] | off <id> | on <id>', description: 'List or enable and disable server principals.', flags: [json], examples: ['acon principal list'], details: ['The list exposes safe metadata only.'] },
  install: { summary: 'Install or list pets and asset packages', usage: 'acon install <name|https-url|dir> [--force] | --list [--json]', description: 'Install a pet or asset package, or list the index.', flags: [flag('--list', 'List packages'), flag('--force', 'Replace an installed package'), json], examples: ['acon install --list'], details: [`ACON_ASSETS_INDEX overrides the default index ${DEFAULT_INDEX}.`, 'Packages install under $AGENTHUB_HOME/console/pets or console/assets; AGENTHUB_HOME defaults to ~/.agenthub.'] },
  version: { summary: 'Show the console version', usage: 'acon version [--json]', description: 'Show the installed console version.', flags: [json], examples: ['acon version'], details: ['The --version and -v aliases also show the version.'] },
  help: { summary: 'Show command help', usage: 'acon help [command] [--json]', description: 'Show the command overview or a command help page.', flags: [json], examples: ['acon help serve'], details: ['Use --help or -h after a command to show its help page.'] },
};
export const GLOBAL_FLAGS = [flag('--help, -h', 'Show command help'), flag('--color', 'Choose auto, always or never', 'WHEN'), flag('--ascii', 'Use ASCII markers')];
export function commandLines(): string[] { return Object.entries(HELP).map(([name, entry]) => `  ${name.padEnd(10)}  ${entry.summary}`); }
