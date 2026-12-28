import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content:string, compressed:boolean, includeMap=true):Buffer {
 const bytes=compressed?deflateSync(Buffer.from(content,'latin1')):Buffer.from(content,'latin1');
 const map=includeMap?' /ToUnicode 4 0 R':'';
 const objects=[
  '1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R /F2 5 0 R >> >> /Contents 3 0 R >> endobj\n',
  `2 0 obj << /Type /Font /Subtype /Type0 /Encoding /Identity-H${map} >> endobj\n`,
  `3 0 obj << /Length ${bytes.length}${compressed?' /Filter /FlateDecode':''} >>\nstream\n${bytes.toString('latin1')}\nendstream\nendobj\n`,
  '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj\n',
 ];
 if(includeMap)objects.push('4 0 obj << /Length 120 >>\nstream\n/CIDInit /ProcSet findresource begin\n12 dict begin begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n5 beginbfchar <002B> <0048> <0048> <0065> <004F> <006C> <0052> <006F> <0053> <0021> endbfchar\nendcmap end end\nendstream\nendobj\n');
 return Buffer.from(`%PDF-1.4\n${objects.join('')}%%EOF\n`,'latin1');
}

describe('PDF selected font state across text objects', () => {
 it.each([false,true])('carries a font, honors pre-BT Tf, and joins objects in order (%s)', compressed => {
  const content='BT /F1 12 Tf <002B0048> Tj ET BT <004F00520053> Tj ET';
  expect(extractPdfText(makePdf(content,compressed))).toEqual({extracted:true,text:'He\nlo!'});
  expect(extractPdfText(makePdf('/F1 12 Tf BT <002B0048> Tj ET BT <004F0052> Tj ET',compressed))).toEqual({extracted:true,text:'He\nlo'});
 });

 it.each([false,true])('replaces and restores the selected font with nested q/Q (%s)', compressed => {
  const content='BT /F1 12 Tf <002B> Tj ET q BT /F2 12 Tf (plain) Tj ET q BT /F1 12 Tf <0048> Tj ET Q BT <004F> Tj ET Q BT <0052> Tj ET';
  expect(extractPdfText(makePdf(content,compressed))).toEqual({extracted:true,text:'H\nplain\ne\nO\no'});
 });

 it('does not let an unmatched Q clear the selected font', () => {
  const content='/F1 12 Tf Q BT <002B> Tj ET';
  expect(extractPdfText(makePdf(content,false))).toEqual({extracted:true,text:'H'});
 });

 it('rejects a carried Identity-H font without a ToUnicode map', () => {
  const result=extractPdfText(makePdf('/F1 12 Tf BT <002B> Tj ET',false,false));
  expect(result).toMatchObject({extracted:false,text:''});
  expect(result.reason).toBeTruthy();
 });
});
