/**
 * Output formatters — JSON, table, and text modes.
 */
import chalk from 'chalk';
import { table as createTable, getBorderCharacters } from 'table';
import { config } from './config.js';

type OutputFormat = 'json' | 'table' | 'text';

export function getFormat(override?: string): OutputFormat {
  return (override || config.get('outputFormat')) as OutputFormat;
}

export function formatOutput(data: unknown, format?: string): string {
  const fmt = getFormat(format);
  switch (fmt) {
    case 'json':
      return JSON.stringify(data, null, 2);
    case 'table':
      return formatTable(data);
    case 'text':
    default:
      return formatText(data);
  }
}

function formatTable(data: unknown): string {
  if (Array.isArray(data) && (data.length === 0 || data.some(row => typeof row === 'object' && row !== null))) {
    const keys = data.reduce<string[]>((allKeys, row) => {
      if (typeof row !== 'object' || row === null) return allKeys;
      for (const key of Object.keys(row as Record<string, unknown>)) {
        if (!allKeys.includes(key)) allKeys.push(key);
      }
      return allKeys;
    }, []);
    if (keys.length === 0) {
      if (!data.some(row => row !== undefined && typeof row !== 'object')) return '';
      keys.push('');
    }
    const header = keys.map(k => chalk.bold.cyan(sanitizeTableText(k)));
    const rows = data.map(row => {
      if (typeof row !== 'object') return keys.map((_, i) => i === 0 ? formatTableValue(row) : '');
      const r = (row ?? {}) as Record<string, unknown>;
      return keys.map(k => truncate(formatTableValue(r[k]), 60));
    });
    return createTable([header, ...rows], {
      border: getBorderCharacters('norc'),
      columnDefault: { width: 20 },
    });
  }
  if (Array.isArray(data)) {
    // Convert each item on its own: String(data) would throw on a symbol.
    return sanitizeTableText(data.map(item => String(item ?? '')).join(','));
  }
  if (typeof data === 'object' && data !== null) {
    const obj = data as Record<string, unknown>;
    const rows = Object.entries(obj).map(([k, v]) => [
      chalk.cyan(sanitizeTableText(k)),
      truncate(formatTableValue(v, 80), 80),
    ]);
    if (rows.length === 0) return '';
    return createTable(rows, {
      border: getBorderCharacters('void'),
      columnDefault: { paddingLeft: 1, paddingRight: 1 },
      drawHorizontalLine: () => false,
    });
  }
  return sanitizeTableText(String(data));
}

function formatTableValue(value: unknown, max = 60): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return sanitizeTableText(truncate(String(value), max));
}

function sanitizeTableText(value: string): string {
  let sanitized = '';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const isLineFeed = code === 0x0a;
    const isCarriageReturnLineFeed = code === 0x0d && value.charCodeAt(i + 1) === 0x0a;

    if (isLineFeed || isCarriageReturnLineFeed) {
      sanitized += value[i];
    } else if (code < 0x20 || code === 0x7f) {
      sanitized += ' ';
    } else {
      sanitized += value[i];
    }
  }
  return sanitized;
}

function formatText(data: unknown): string {
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) {
    return data.map((item, i) => {
      if (typeof item === 'object' && item !== null) {
        const obj = item as Record<string, unknown>;
        const lines = Object.entries(obj)
          .map(([k, v]) => `  ${chalk.dim(k)}: ${formatTextValue(v)}`)
          .join('\n');
        return `${chalk.bold(`[${i + 1}]`)}\n${lines}`;
      }
      return `  ${item}`;
    }).join('\n\n');
  }
  if (typeof data === 'object' && data !== null) {
    const obj = data as Record<string, unknown>;
    return Object.entries(obj)
      .map(([k, v]) => {
        if (typeof v === 'object' && v !== null) {
          return `${chalk.bold.cyan(k)}:\n${indent(JSON.stringify(v, null, 2), 2)}`;
        }
        return `${chalk.bold.cyan(k)}: ${v}`;
      })
      .join('\n');
  }
  return String(data);
}

function formatTextValue(value: unknown): string {
  if (typeof value === 'object' && value !== null) {
    return JSON.stringify(value, null, 2);
  }
  return String(value);
}

function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  // Drop a high surrogate left at the cut so a character is never split in half.
  return str.slice(0, max - 3).replace(/[\uD800-\uDBFF]$/, '') + '...';
}

function indent(str: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return str.split('\n').map(line => pad + line).join('\n');
}

export function printSuccess(message: string): void {
  console.log(chalk.green('✓') + ' ' + message);
}

export function printError(message: string): void {
  console.error(chalk.red('✗') + ' ' + message);
}

export function printWarning(message: string): void {
  console.log(chalk.yellow('⚠') + ' ' + message);
}

export function printHeader(title: string): void {
  console.log(chalk.bold.red(`\n  ${title}`));
  console.log(chalk.dim('  ' + '─'.repeat(title.length + 4)));
}
