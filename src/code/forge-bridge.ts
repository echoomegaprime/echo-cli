import { join } from 'node:path';
import type { StdioConfig } from '../prime/stdio.js';

/** Operator-only transport. No SSH command, option or path is supplied by a model or a checkout.
 * The host identity and all broker permissions remain those of the installed FORGE service. */
export function forgeBridge(): StdioConfig {
  const command = process.platform === 'win32'
    ? join(process.env.SystemRoot || 'C:\\Windows','System32','OpenSSH','ssh.exe') : '/usr/bin/ssh';
  return {command, args:['-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ClearAllForwardings=yes','-o','ConnectTimeout=6','forge','/usr/bin/node',
    '/home/forge/prime-prod/app/dist/bridge/sdk-stdio.js']};
}
