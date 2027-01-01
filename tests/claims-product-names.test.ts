import { checkClaims, extractClaims } from '../src/code/claims.js';
import { describe, expect, it } from 'vitest';

const names = [
  'Node.js', 'Next.js', 'Vue.js', 'React.js', 'Express.js', 'Nuxt.js', 'Three.js', 'D3.js',
];
const pathClaim = (answer: string, value: string) => {
  const start = answer.indexOf(value);
  return { kind: 'path', value, start, end: start + value.length };
};

describe('product names that end in .js', () => {
  it.each(names)('does not claim %s in prose', name => {
    const answers = [
      name,
      `The server runs on ${name} today`,
      `The server runs on ${name}.`,
      `With ${name}, the server starts`,
      `The runtime (${name}) is installed`,
      `The runtime is **${name}**.`,
    ];
    for (const answer of answers) expect(extractClaims(answer), answer).toEqual([]);
  });

  it('reports nothing for an answer that only contains product names', () => {
    const answer = `We support ${names.join(', ')}.`;
    expect(checkClaims(answer, ['unrelated evidence'])).toEqual({
      total: 0, verified: 0, unverified: [], byKind: {},
    });
  });

  it.each(['server.js', 'package.json', 'src/server.js', 'src/code/agent.ts'])(
    'keeps the real file %s as a path claim', file => {
      const answer = `Open ${file}.`;
      expect(extractClaims(answer)).toEqual([pathClaim(answer, file)]);
    },
  );

  it('keeps a product name at the end of a longer path as one complete path claim', () => {
    const answer = 'See src/Node.js and lib/Vue.js.';
    expect(extractClaims(answer)).toEqual([
      pathClaim(answer, 'src/Node.js'),
      pathClaim(answer, 'lib/Vue.js'),
    ]);
  });

  it.each(['C:\\Node.js', 'Node.js/', 'Node.js.map', 'Node.js-config.json'])(
    'still claims the name where it does not stand alone in %s', answer => {
      expect(extractClaims(answer)).toEqual([pathClaim(answer, 'Node.js')]);
    },
  );

  it('finds a real file beside a product name with exact offsets', () => {
    const answer = 'Node.js starts server.js, and Vue.js is set up in src/main.ts.';
    const files = [pathClaim(answer, 'server.js'), pathClaim(answer, 'src/main.ts')];
    expect(extractClaims(answer)).toEqual(files);
    expect(checkClaims(answer, ['nothing']).unverified).toEqual(files);
  });
});
