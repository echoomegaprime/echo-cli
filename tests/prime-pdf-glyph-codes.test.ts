import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content:string, compressed:boolean, font:string, cmap?:string):Buffer {
 const contentBytes=compressed?deflateSync(Buffer.from(content,'latin1')):Buffer.from(content,'latin1');
 const objects=[
  `1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >> endobj\n`,
  font,
  `3 0 obj << /Length ${contentBytes.length}${compressed?' /Filter /FlateDecode':''} >>\nstream\n${contentBytes.toString('latin1')}\nendstream\nendobj\n`,
 ];
 if(cmap)objects.push(cmap);
 return Buffer.from(`%PDF-1.4\n${objects.join('')}%%EOF\n`,'latin1');
}

const type0Font='2 0 obj << /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 4 0 R >> endobj\n';
const cmap='4 0 obj << /Length 100 >>\nstream\n/CIDInit /ProcSet findresource begin\n12 dict begin begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n4 beginbfchar <002B> <0048> <0048> <0065> <004F> <006C> <0052> <006F> endbfchar\nendcmap end end\nendstream\nendobj\n';

describe('PDF Type0 glyph-code extraction', () => {
 it.each([false, true])('uses ToUnicode for literal, hex, and TJ text in %s streams', compressed => {
  const literal='BT /F1 12 Tf (\\000+\\000H\\000O\\000O\\000R) Tj ET';
  const hex='BT /F1 12 Tf <002B0048004F004F0052> Tj ET';
  const tj='BT /F1 12 Tf [(\\000+\\000H) -100 (\\000O\\000O\\000R)] TJ ET';
  for(const content of [literal,hex,tj])expect(extractPdfText(makePdf(content,compressed,type0Font,cmap))).toEqual({extracted:true,text:'Hello'});
 });

 it.each([false, true])('rejects Identity-H without ToUnicode in %s streams', compressed => {
  const result=extractPdfText(makePdf('BT /F1 12 Tf <002B0048004F004F0052> Tj ET',compressed,type0Font));
  expect(result).toMatchObject({extracted:false,text:''});
  expect(result.reason).toBeTruthy();
 });

 it('keeps simple Helvetica WinAnsi extraction', () => {
  const font='2 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n';
  expect(extractPdfText(makePdf('BT /F1 12 Tf (Hello) Tj ET',false,font))).toEqual({extracted:true,text:'Hello'});
  expect(extractPdfText(makePdf('BT /F1 12 Tf <48656C6C6F> Tj ET',false,font))).toEqual({extracted:true,text:'Hello'});
 });
});
