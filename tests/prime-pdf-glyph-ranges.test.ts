import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractPdfText } from '../src/prime/uploads.js';

function makePdf(content:string, compressed:boolean, sections?:string):Buffer {
 const plain=Buffer.from(content,'latin1');
 const data=compressed?deflateSync(plain):plain;
 const filter=compressed?' /Filter /FlateDecode':'';
 const toUnicode=sections===undefined?'':' /ToUnicode 4 0 R';
 const objects=[
  '1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 3 0 R >> endobj\n',
  `2 0 obj << /Type /Font /Subtype /Type0 /Encoding /Identity-H${toUnicode} >> endobj\n`,
  `3 0 obj << /Length ${data.length}${filter} >>\nstream\n`,
  `${data.toString('latin1')}\nendstream\nendobj\n`,
 ];
 if(sections!==undefined){
  const cmap=[
   '/CIDInit /ProcSet findresource begin',
   '12 dict begin begincmap',
   '1 begincodespacerange <0000> <FFFF> endcodespacerange',
   sections,
   'endcmap end end',
  ].join('\n');
  objects.push(`4 0 obj << /Length ${cmap.length} >>\nstream\n${cmap}\nendstream\nendobj\n`);
 }
 return Buffer.from(`%PDF-1.4\n${objects.join('')}%%EOF\n`,'latin1');
}

function extractHex(codes:string, sections?:string) {
 return extractPdfText(makePdf(`BT /F1 12 Tf <${codes}> Tj ET`,false,sections));
}

const singleH='1 beginbfchar\n<002B> <0048>\nendbfchar';
const lowerCase='1 beginbfrange\n<0044> <005D> <0061>\nendbfrange';
const hello=[
 'BT /F1 12 Tf (\\000+\\000H\\000O\\000O\\000R) Tj ET',
 'BT /F1 12 Tf <002B0048004F004F0052> Tj ET',
 'BT /F1 12 Tf [(\\000+\\000H) -100 <004F004F> (\\000R)] TJ ET',
];

describe('PDF ToUnicode bfrange extraction', () => {
 it.each([false, true])('combines bfchar and bfrange sections, compressed: %s', compressed => {
  for(const sections of [`${singleH}\n${lowerCase}`,`${lowerCase}\n${singleH}`]){
   for(const content of hello){
    const result=extractPdfText(makePdf(content,compressed,sections));
    expect(result).toEqual({extracted:true,text:'Hello'});
   }
  }
 });

 it.each([false, true])('uses a map that has only ranges, compressed: %s', compressed => {
  const sections='2 beginbfrange\n<0024> <003D> <0041>\n<0044> <005D> <0061>\nendbfrange';
  for(const content of hello){
   const result=extractPdfText(makePdf(content,compressed,sections));
   expect(result).toEqual({extracted:true,text:'Hello'});
  }
 });

 it('maps both ends of a range and nothing beyond them', () => {
  expect(extractHex('00430044005D005E',lowerCase)).toEqual({extracted:true,text:'az'});
 });

 it('maps a bracketed list in order, up to the last code', () => {
  const list='<0010> <0012> [<0051> <00660069>\n<D83DDE00> <005A>]';
  const sections=`2 beginbfrange\n${list}\n<0020> <0021> <0061>\nendbfrange`;
  const result=extractHex('00100011001200130020',sections);
  expect(result).toEqual({extracted:true,text:'Qfi\u{1F600}a'});
 });

 it('advances only the last character of a start value', () => {
  const ranges='<0001> <0002> <00410061>\n<0003> <0004> <D83DDE00>';
  const result=extractHex('0001000200030004',`2 beginbfrange\n${ranges}\nendbfrange`);
  expect(result).toEqual({extracted:true,text:'AaAb\u{1F600}\u{1F601}'});
 });

 it('accepts a full-width range and refuses a map that expands past every code', () => {
  const full='<0000> <FFFF> <0000>';
  const once=extractHex('00480069',`1 beginbfrange\n${full}\nendbfrange`);
  expect(once).toEqual({extracted:true,text:'Hi'});
  const twice=extractHex('00480069',`2 beginbfrange\n${full}\n${full}\nendbfrange`);
  expect(twice).toMatchObject({extracted:false,text:''});
  expect(twice.reason).toBeTruthy();
 });

 it('keeps bfchar-only maps and fonts without a map unchanged', () => {
  const pairs='<002B> <0048> <0048> <0065> <004F> <006C> <0052> <006F>';
  const codes='002B0048004F004F0052';
  const single=extractHex(codes,`4 beginbfchar ${pairs} endbfchar`);
  expect(single).toEqual({extracted:true,text:'Hello'});
  const missing=extractHex(codes);
  expect(missing).toMatchObject({extracted:false,text:''});
  expect(missing.reason).toBeTruthy();
 });
});
