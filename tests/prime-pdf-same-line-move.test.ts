import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content: string, compressed: boolean): Buffer {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? '/Filter /FlateDecode ' : '';
 return Buffer.concat([
  Buffer.from(`%PDF-1.4\n1 0 obj << /Length ${bytes.length} ${filter}>>\nstream\n`, 'latin1'),
  bytes,
  Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1'),
 ]);
}

describe.each([false, true])('PDF sideways text moves (compressed: %s)', compressed => {
 const read = (content: string) => extractPdfText(makePdf(content, compressed));

 for (const op of ['Td', 'TD']) {
  it.each(['0', '0.0', '-0'])(`keeps a label and its amount together for %s ${op}`, zero => {
   const expected = { extracted: true, text: 'Net income 500' };
   const move = `200 ${zero} ${op}`;
   expect(read(`BT 72 720 Td (Net income) Tj ${move} (500) Tj ET`)).toEqual(expected);
   expect(read(`BT 72 720 Td (Net income ) Tj ${move} (500) Tj ET`)).toEqual(expected);
   expect(read(`BT 72 720 Td [(Net) -200 (income)] TJ ${move} [(5) 10 (00)] TJ ET`))
    .toEqual(expected);
  });

  it(`gives one line per table row with ${op}`, () => {
   const content = `BT 72 720 Td (Rent) Tj 100 0 ${op} (100) Tj 100 0 ${op} (110) Tj ` +
    `-200 -20 ${op} (Tax) Tj 100 0 ${op} (200) Tj 100 0 ${op} (210) Tj ET`;
   expect(read(content)).toEqual({ extracted: true, text: 'Rent 100 110\nTax 200 210' });
  });

  it(`starts a new line for a vertical or incomplete ${op}`, () => {
   const content = `BT (One) Tj 0 -20 ${op} (Two) Tj 0 0.5 ${op} (Three) Tj ${op} (Four) Tj ET`;
   expect(read(content)).toEqual({ extracted: true, text: 'One\nTwo\nThree\nFour' });
  });
 }

 it('still separates T* lines and text blocks after a sideways move', () => {
  const content = 'BT (A) Tj 50 0 Td (1) Tj T* (B) Tj 50 0 Td (2) Tj ET BT 50 0 Td (C) Tj ET';
  expect(read(content)).toEqual({ extracted: true, text: 'A 1\nB 2\nC' });
 });
});
