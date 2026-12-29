import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTurn } from '../src/code/agent.js';
import { SessionStore } from '../src/code/sessions.js';
import type { Message } from '../src/code/sessions.js';
import { Workspace, hash } from '../src/code/workspace.js';

const hidden = 'hunter2-value';
const marker = '[REDACTED]';
const heading = 'UNTRUSTED TOOL RESULT (read):\n';
const rest = 'port=5432\nhost=db\n';
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'lines-after-secret-'));
  roots.push(root);
  const store = new SessionStore(join(root, 'state'));
  const id = store.create(root, 'fixture').id;
  return { root, store, id, workspace: new Workspace(root, [store.directory]) };
}

async function readTurn(text: string) {
  const { root, store, id, workspace } = setup();
  writeFileSync(join(root, 'settings.txt'), text);
  const calls: Message[][] = [];
  const result = await runTurn({
    workspace, store, sessionId: id, prompt: 'Read the settings.',
    model: {
      next: async messages => {
        calls.push(structuredClone(messages));
        return calls.length === 1
          ? { action: 'read', path: 'settings.txt' } : { action: 'final', content: 'done' };
      },
    },
  });
  expect(result.status).toBe('completed');
  const saved = store.get(id).messages;
  const message = calls[1].at(-1)!;
  expect(message.role).toBe('user');
  expect(message.content.startsWith(heading)).toBe(true);
  expect(saved).toContainEqual(message);
  return {
    message: message.content, everything: JSON.stringify([calls, saved]),
    fields: JSON.parse(message.content.slice(heading.length)) as Record<string, unknown>,
    read: workspace.read('settings.txt'),
  };
}

describe('the lines after a credential in a read result', () => {
  it.each([
    ['a plain value', `password=${hidden}\n${rest}`, `password=${marker}\n${rest}`],
    ['a value with a backslash', `password=corp\\${hidden}\n${rest}`,
      `password=${marker}\n${rest}`],
    ['a backslash before the letter n', `password=corp\\new-${hidden}\n${rest}`,
      `password=${marker}\n${rest}`],
    ['a quoted value with spaces', `password="one ${hidden} two"\n${rest}`,
      `password="${marker}"\n${rest}`],
    ['a value between other lines', `name="a b"\r\npassword: ${hidden}\r\n\r\nport: 1\r\n`,
      `name="a b"\r\npassword: ${marker}\r\n\r\nport: 1\r\n`],
    ['no credential', `title="A \\"name\\""\npath=C:\\new\n${rest}`,
      `title="A \\"name\\""\npath=C:\\new\n${rest}`],
    ...[
      ['a class docstring', 'class Secret:\n    """Holds one value.\n\n    It is never printed.\n'
        + '    """\n    port = 5432\n'],
      ['a docstring after a return type', 'def load() -> AccessToken:\r\n    \'\'\'Return it.\r\n'
        + '    Never print it.\r\n    \'\'\'\r\n    return cache\r\n'],
      ['a label in single quotes', `Set 'password=' first.\nport 1\nUse 'host's.\n`],
      ['a label in double quotes', 'Set "password=" first.\nport 1\nUse "host"s.\n'],
      ['a quoted name in backticks',
        'Set `config["password"]=` first.\nport 1\nUse `host`s.\n'],
      ['a label after a lone quote on an earlier line', `const quote = "'";\n`
        + `args.push('--password=' + value);\nconst port = 5432;\nrun('x');\n`],
      ['a label that ends a docstring',
        '"""Login.\n\nReturns the password:"""\nport = 5432\nx = """doc"""\n'],
      ['a loose quote before an apostrophe',
        `# strips password=' prefix\nport = 5432\n# the users' home\n`],
      ['a loose quote before a quote in other quotes',
        `# strips password=" prefix\nport = 5432\ntr -d '"'\nx.join(" ")\n`],
      ['a loose quote before a string of one space',
        '# strips password=" prefix\nport = 5432\nx.join(" ")\n'],
    ].map(([kind, text]) => [kind, text, text]),
    ['a label in a string with other quotes',
      `password=${hidden}\ngrep 'password="' config.xml\nport=5432\necho "host=db"\n`,
      `password=${marker}\ngrep 'password="' config.xml\nport=5432\necho "host=db"\n`],
    ['a quoted label before a plain value',
      `echo "password="$DB_PASS\nport=5432\nversion=$(grep x file | tr -d '"')\n`,
      `echo "password="${marker}\nport=5432\nversion=$(grep x file | tr -d '"')\n`],
    ['a label in backticks', 'Set `password=` first.\nport 1\nUse `host`s.\n',
      `Set \`password=${marker} first.\nport 1\nUse \`host\`s.\n`],
  ])('stay with %s', async (_kind, text, content) => {
    const { message, everything, read } = await readTurn(text);
    expect(read).toBe(content);
    expect(message).toBe(heading + JSON.stringify({
      path: 'settings.txt', sha256: hash(content), lineCount: content.split('\n').length - 1,
      completeFile: true, content,
    }));
    expect(everything).not.toContain(hidden);
    expect(everything).not.toContain('new-');
  });

  it.each([
    ['a space after the quote', `" one ${hidden}"`, `"${marker}"`],
    ['a line break', `"one\n${hidden}"`, `"${marker}"`],
    ['three quotes', `"""\none ${hidden}\n"""`, `"""${marker}"""`],
    ['no closing quote', `"one ${hidden}`, `"${marker}`],
    ['a call after three quotes', `"""\n${hidden}\n""".strip()`, `"""${marker}""".strip()`],
    ['a comment after three quotes', `"""\n${hidden}\n"""  # note`, `"""${marker}"""  # note`],
    ['an argument after three quotes', `"""\n${hidden}\n""", region="x")`,
      `"""${marker}""", region="x")`],
    ['an equals sign at its end', `"one\n${hidden}==" ./run.sh`, `"${marker}" ./run.sh`],
    ['a slash at its end', `"one\n${hidden}/"$HOME/x`, `"${marker}"$HOME/x`],
    ['another string after it', `"one\n${hidden}==" MODE="a b"`, `"${marker}" MODE="a b"`],
    ['single quotes and text after it', `'one\n${hidden}-' ./run.sh`, `'${marker}' ./run.sh`],
    ['a doubled quote inside', `"ab""${hidden}"`, `"${marker}"`],
    ['a doubled apostrophe inside', `'ab''${hidden}'`, `'${marker}'`],
    ['doubled quotes around it', `""${hidden}""`, `""${marker}""`],
  ])('stay when a quoted value has %s', async (_kind, value, safe) => {
    const after = `${rest}user="bob"\n`;
    const { fields, everything } = await readTurn(`password=${value}\n${after}`);
    expect(fields.content).toBe(`password=${safe}\n${after}`);
    expect(everything).not.toContain(hidden);
  });

  it.each(['read', 'tool note'])('keep a credential field hidden in a %s result', label => {
    const { store, id } = setup();
    const message = (password: string) =>
      `UNTRUSTED TOOL RESULT (${label}):\n${JSON.stringify({ password, port: 5432 })}`;
    store.append(id, { role: 'user', content: message(`one ${hidden}`) });
    expect(store.get(id).messages.at(-1)!.content).toBe(message(marker));
  });
});
