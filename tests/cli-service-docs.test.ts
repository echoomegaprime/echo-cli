import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BASE_URL, DEFAULT_PORT, DEFAULT_TIME_LIMIT, SERVICE_ERRORS, servedActions,
  type JsonSchema,
} from '../src/service.js';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const page = read('docs/service.md');

/** The cells of each body row of the table under a heading, with code marks kept. */
function tableUnder(heading: string): string[][] {
  const section = page.split(`\n## ${heading}\n`)[1]?.split('\n## ')[0] ?? '';
  return section.split('\n').filter(line => line.startsWith('| `'))
    .map(line => line.slice(2, -2).split(' | '));
}

const words = (values: unknown) => (values as string[]).map(value => `\`${value}\``).join(', ');

/** What the page has to say about the values a field accepts; '' means any text. */
function valuesOf(schema: JsonSchema): string {
  if (schema.type === 'integer') return `whole number, ${schema.minimum} to ${schema.maximum}`;
  if (schema.type === 'array') return `list of ${words((schema.items as JsonSchema).enum)}`;
  if (schema.enum) return `one of ${words(schema.enum)}`;
  return '';
}

describe('docs/service.md', () => {
  it('lists every served action with its command and its exact fields', () => {
    const expected = servedActions().map(({ id, command, input }) => {
      const fields = input.map(({ name, required, schema }) => {
        const notes = [required ? 'required' : '', valuesOf(schema)].filter(Boolean).join('; ');
        return `\`${name}\`${notes ? ` (${notes})` : ''}`;
      });
      return [`\`${id}\``, `\`echo ${command}\``, fields.join('<br>') || 'none'];
    });
    expect(expected.length).toBeGreaterThan(0);
    expect(tableUnder('Actions')).toEqual(expected);
  });

  it('lists every error code with its HTTP status, and no other code', () => {
    const documented = tableUnder('Errors').map(([code, status, meaning]) => {
      expect(meaning?.trim()).toBeTruthy();
      return [code, Number(status)];
    });
    expect(documented).toEqual(
      Object.entries(SERVICE_ERRORS).map(([code, status]) => [`\`${code}\``, status]),
    );
  });

  it('names the defaults of the service', () => {
    expect(page).toContain(DEFAULT_BASE_URL);
    expect(page).toContain(`\`--port <n>\` (default ${DEFAULT_PORT})`);
    expect(page).toContain(`\`--time-limit <ms>\` (default ${DEFAULT_TIME_LIMIT})`);
  });

  it('lists every reason the check can give, and no other', () => {
    const source = read('src/capability-check.ts');
    const reasons = source.match(/reason\?: ([^;]+);/)?.[1]?.match(/\w+/g) ?? [];
    expect(reasons.length).toBeGreaterThan(0);
    expect(tableUnder('Check the service').map(([reason]) => reason))
      .toEqual(reasons.map(reason => `\`${reason}\``));
  });

  it('gives an examples file the check accepts', () => {
    const section = page.split('\n## Check the service\n')[1]?.split('\n## ')[0] ?? '';
    const examples = JSON.parse(section.match(/```json\n([\s\S]*?)```/)?.[1] ?? '{}');
    expect(Object.keys(examples).length).toBeGreaterThan(0);
    for (const [id, input] of Object.entries<object>(examples)) {
      const action = servedActions().find(served => served.id === id);
      expect(action, id).toBeDefined();
      const names = action!.input.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining(Object.keys(input)));
      for (const field of action!.input.filter(({ required }) => required)) {
        expect(input).toHaveProperty(field.name);
      }
    }
  });

  it('is linked from the README', () => {
    expect(read('README.md')).toContain('(docs/service.md)');
  });
});
