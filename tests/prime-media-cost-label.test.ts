import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import type {Capability} from '../src/prime/hub.js';
import {describeCandidate} from '../src/prime/media.js';

const IMAGE='echo.acme.text2img',PRO='echo.acme.text2img-pro';
const cap=(id:string,description:string):Capability=>(
 {id,registered:true,health:'green',category:'image',description});
const snapshot=(JSON.parse(
 readFileSync(new URL('../ui/echo-prime/catalog.json',import.meta.url),'utf8'),
) as {capabilities:Capability[]}).capabilities;

describe('media cost label from the description',()=>{
 it.each([
  [IMAGE,'Image generator. COSTS $0.04 per image.'],
  [IMAGE,'Image generator, $0.50 per call.'],
  [IMAGE,'Image generator, $.04 per image.'],
  [IMAGE,'Image generator, $10 per batch.'],
  [IMAGE,'On-prem queue in front of a hosted model, $0.04 per image.'],
  [IMAGE,'$0 for the first image, then $0.04 per image.'],
  [IMAGE,'COSTS $0.04 per image, no quota.'],
  [IMAGE,'Royalty-free images. COSTS $ (tier-1).'],
  [IMAGE,'Royalty-free images from a free-form prompt.'],
  [IMAGE,'Hosted; the free default is another tool.'],
  [PRO,'Royalty-free images. COSTS $ (tier-1).'],
  [PRO,'Image generator, $0.50 per call.'],
 ])('%s is paid-low: %s',(id,description)=>{
  const candidate=describeCandidate(cap(id,description));
  expect(candidate?.cost).toBe('paid-low');
  expect(candidate?.costNote).not.toContain('$0');
 });

 it.each([
  [IMAGE,'Royalty-free images. COSTS QUOTA (tier-1).','quota'],
  [IMAGE,'Free-form prompt. COSTS QUOTA, about $0.04 per image.','quota'],
  [PRO,'Royalty-free images from a free-form prompt.','paid-mid'],
 ])('%s with %s is %s',(id,description,cost)=>{
  const candidate=describeCandidate(cap(id,description));
  expect(candidate?.cost).toBe(cost);
  expect(candidate?.costNote).not.toContain('$0');
 });

 it.each([
  'Routed text-to-image ($0). Picks the best backend.',
  'On-prem, $0, filter-free text-to-image generation.',
  'Local text-to-image, $0.',
  'Local text-to-image, $0.00 per image.',
  'Local text-to-image. COSTS $0.',
  'Routed on-prem text-to-image.',
 ])('stays free: %s',description=>{
  expect(describeCandidate(cap(IMAGE,description)))
   .toMatchObject({cost:'free',costNote:'$0 on-prem'});
 });

 it('labels the shipped ElevenLabs synthesize entry as paid',()=>{
  const row=snapshot.find(c=>c.id==='echo.voice.elevenlabs.synthesize');
  expect(row).toBeDefined();
  const candidate=describeCandidate(row!);
  expect(candidate?.cost).toBe('paid-low');
  expect(candidate?.costNote).not.toContain('$0');
 });

 it('keeps a cost set in the ranking table over the description',()=>{
  expect(describeCandidate(cap('echo.voice.speak','COSTS $0.04 per call'))?.cost).toBe('free');
  expect(describeCandidate(cap('echo.elevenlabs.tts','On-prem, $0'))?.cost).toBe('quota');
 });
});
