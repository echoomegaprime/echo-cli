import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

type Layout = 'direct' | 'referenced' | 'inherited';
interface Options { layout?: Layout; array?: boolean; compressed?: boolean }
interface PageSpec { letters?: string; show: string }

const CODES = '<000100020003> Tj';
const CAT: PageSpec = { letters: 'Cat', show: CODES };
const DOG: PageSpec = { letters: 'Dog', show: CODES };
const PLAIN: PageSpec = { show: '(Plain text) Tj' };

function object(id: number, body: string): string {
 return `${id} 0 obj ${body}\nendobj\n`;
}

function stream(id: number, content: string, compressed = false, extra = ''): string {
 const plain = Buffer.from(content, 'latin1');
 const bytes = compressed ? deflateSync(plain) : plain;
 const filter = compressed ? ' /Filter /FlateDecode' : '';
 const dictionary = `<< /Length ${bytes.length}${filter}${extra} >>`;
 return object(id, `${dictionary}\nstream\n${bytes.toString('latin1')}\nendstream`);
}

/** Maps the codes 0001, 0002, ... to the given letters. */
function compositeFont(id: number, letters: string): string {
 const pairs = [...letters].map((letter, index) => {
  const code = (index + 1).toString(16).padStart(4, '0');
  return `<${code}> <${letter.charCodeAt(0).toString(16).padStart(4, '0')}>`;
 });
 const type = '/Type /Font /Subtype /Type0 /Encoding /Identity-H';
 return object(id, `<< ${type} /ToUnicode ${id + 1} 0 R >>`) +
  stream(id + 1, `${pairs.length} beginbfchar\n${pairs.join('\n')}\nendbfchar`);
}

function plainFont(id: number): string {
 const type = '/Type /Font /Subtype /Type1 /BaseFont /Helvetica';
 return object(id, `<< ${type} /Encoding /WinAnsiEncoding >>`);
}

function makePdf(kids: number[], objects: string): Buffer {
 const refs = kids.map(id => `${id} 0 R`).join(' ');
 return Buffer.from(
  '%PDF-1.4\n' + object(1, '<< /Type /Catalog /Pages 2 0 R >>') +
  object(2, `<< /Type /Pages /Kids [${refs}] /Count ${kids.length} >>`) +
  `${objects}trailer << /Root 1 0 R >>\n%%EOF\n`,
  'latin1',
 );
}

/** Gives every page its own Pages node, so that inherited resources can differ too. */
function makePages(pages: PageSpec[], options: Options = {}): Buffer {
 const { layout = 'direct', array = false, compressed = false } = options;
 const kids = pages.map((_page, index) => (index + 1) * 10);
 const objects = pages.map((page, index) => {
  const id = kids[index];
  const fonts = `<< /Font << /F1 ${id + 3} 0 R >> >>`;
  const resources = ` /Resources ${layout === 'referenced' ? `${id + 2} 0 R` : fonts}`;
  const inherited = layout === 'inherited';
  const contents = array ? `[${id + 6} 0 R ${id + 5} 0 R]` : `${id + 5} 0 R`;
  const node = `/Type /Pages /Parent 2 0 R /Kids [${id + 1} 0 R] /Count 1`;
  const leaf = `/Type /Page /Parent ${id} 0 R /Contents ${contents}`;
  return object(id, `<< ${node}${inherited ? resources : ''} >>`) +
   object(id + 1, `<< ${leaf}${inherited ? '' : resources} >>`) +
   (layout === 'referenced' ? object(id + 2, fonts) : '') +
   (page.letters ? compositeFont(id + 3, page.letters) : plainFont(id + 3)) +
   (array ? stream(id + 6, 'q', compressed) : '') +
   stream(id + 5, `BT /F1 12 Tf ${page.show} ET`, compressed);
 });
 return makePdf(kids, objects.join(''));
}

const variants = (['direct', 'referenced', 'inherited'] as const).flatMap(layout =>
 [false, true].flatMap(array =>
  [false, true].map(compressed => ({ layout, array, compressed }))));

describe('PDF fonts that share a resource name across pages', () => {
 it.each(variants)(
  'uses the fonts of each page: $layout, array $array, compressed $compressed',
  options => {
   const read = (...pages: PageSpec[]) => extractPdfText(makePages(pages, options));
   expect(read(CAT, DOG)).toEqual({ extracted: true, text: 'Cat\nDog' });
   expect(read(DOG, CAT)).toEqual({ extracted: true, text: 'Dog\nCat' });
   expect(read(PLAIN, CAT)).toEqual({ extracted: true, text: 'Plain text\nCat' });
   expect(read(CAT, PLAIN)).toEqual({ extracted: true, text: 'Cat\nPlain text' });
  },
 );

 it('follows separate Font and Contents objects past strings with delimiters', () => {
  const page = '/Type /Page /Parent 2 0 R /Note (a >> \\) (b) /Contents 9 0 R)';
  const pdf = makePdf([3, 4],
   object(3, `<< ${page} /Resources << /Font 5 0 R >> /Contents 6 0 R >>`) +
   object(4, '<< /Type /Page /Resources << /Font << /F1 20 0 R >> >> /Contents 8 0 R >>') +
   object(5, '<< /F1 10 0 R >>') + object(6, '[7 0 R]') +
   compositeFont(10, 'Cat') + compositeFont(20, 'Dog') +
   stream(7, `BT /F1 12 Tf ${CODES} ET`) + stream(8, `BT /F1 12 Tf ${CODES} ET`));
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Cat\nDog' });
 });

 it('keeps the text of pages that share one font object', () => {
  const page = (contents: number) => '<< /Type /Page /Parent 2 0 R ' +
   `/Resources << /Font << /F1 10 0 R >> >> /Contents ${contents} 0 R >>`;
  const pdf = makePdf([3, 4],
   object(3, page(5)) + object(4, page(6)) + compositeFont(10, 'Cat') +
   stream(5, `BT /F1 12 Tf ${CODES} ET`) + stream(6, 'BT /F1 12 Tf <00030002> Tj ET'));
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Cat\nta' });
 });

 it('still reads a stream that belongs to no page with the fonts of the document', () => {
  const form = ' /Subtype /Form /Resources << /Font << /F1 10 0 R >> >>';
  const pdf = makePdf([3],
   object(3, '<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 5 0 R >>') +
   stream(5, 'BT (Page) Tj ET') + compositeFont(10, 'Cat') +
   stream(6, `BT /F1 12 Tf ${CODES} ET`, false, form));
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Page\nCat' });
 });

 it('ends when the Parent references form a cycle', () => {
  const pdf = makePdf([3],
   object(3, '<< /Type /Page /Parent 4 0 R /Contents 5 0 R >>') +
   object(4, '<< /Type /Pages /Parent 4 0 R /Kids [3 0 R] /Count 1 >>') +
   stream(5, 'BT /F1 12 Tf (Page) Tj ET'));
  expect(extractPdfText(pdf)).toEqual({ extracted: true, text: 'Page' });
 });
});
