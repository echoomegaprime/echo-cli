import { join } from 'node:path';
import type { StdioConfig } from '../prime/stdio.js';

/** Operator-only transport. No SSH command, option or path is supplied by a model or a checkout.
 * The host identity and all broker permissions remain those of the installed FORGE service. */
export function forgeBridge(): StdioConfig {
  const command = process.platform === 'win32'
    ? join(process.env.SystemRoot || 'C:\\Windows','System32','OpenSSH','ssh.exe') : '/usr/bin/ssh';
  // Only this fixed local client gets the agent socket. -a keeps the agent off the remote host.
  const sock = process.env.SSH_AUTH_SOCK;
  const agent = process.platform !== 'win32' && sock?.startsWith('/') && !/[\p{Cc}]/u.test(sock)
    ? {env:{SSH_AUTH_SOCK:sock}} : {};
  return {command, ...agent, args:['-T','-a','-x','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes',
    '-o','ClearAllForwardings=yes','-o','ConnectTimeout=6','forge','/usr/bin/node',
    '/home/forge/prime-prod/app/dist/bridge/sdk-stdio.js']};
}
