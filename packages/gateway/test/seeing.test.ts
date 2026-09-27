import { describe, it, expect } from 'vitest';
import {
  Seeing, SeenExtract, IMAGE_KINDS, type VisionModel,
} from '../src/capabilities/seeing.js';

/**
 * Reading a picture (ledger #119, #122).
 *
 * `read_document` says plainly that it does not OCR a scan, so a photographed
 * receipt, a scanned letter and a screenshot of an error were files she could
 * not read at all — and the commonest way anyone captures something on a phone
 * had no home here.
 *
 * The tests that matter most are the ones about what cannot happen. An image is
 * written by whoever made it, and a model reading one will cheerfully follow
 * instructions painted into the pixels — so what crosses the boundary is a
 * typed extract with no free-running description in it (Concerns §2).
 */

const model = (reply: string | null): VisionModel => ({
  model: 'test-vision',
  see: async () => reply,
});

const GOOD = JSON.stringify({
  kind: 'receipt',
  text: 'CAFE ROMA\nFlat white 3.20\nTotal 3.20',
  caption: 'a coffee shop receipt',
  wordless: false,
});

describe('looking at an image', () => {
  it('returns a typed extract', async () => {
    const seen = await new Seeing(model(GOOD)).look(Buffer.from('x'));
    expect(seen).toMatchObject({ kind: 'receipt', wordless: false });
    expect(seen?.text).toContain('Flat white');
  });

  it('unwraps a fenced reply, which models produce as often as not', async () => {
    const fenced = '```json\n' + GOOD + '\n```';
    expect(await new Seeing(model(fenced)).look(Buffer.from('x'))).not.toBeNull();
  });

  it('reports unconfigured with no model, and looks at nothing', async () => {
    const seeing = new Seeing(null);
    expect(seeing.capability().status).toBe('unconfigured');
    expect(await seeing.look(Buffer.from('x'))).toBeNull();
  });

  it('returns null rather than throwing when the model says nothing useful', async () => {
    /**
     * An image she cannot read is an ordinary state, not an error worth
     * failing a sweep over (D-36).
     */
    expect(await new Seeing(model(null)).look(Buffer.from('x'))).toBeNull();
    expect(await new Seeing(model('I am sorry, I cannot')).look(Buffer.from('x'))).toBeNull();
    expect(await new Seeing(model('{"kind":"nonsense"}')).look(Buffer.from('x'))).toBeNull();
  });

  it('refuses a reply whose text is longer than the schema allows', async () => {
    const huge = JSON.stringify({
      kind: 'document', text: 'x'.repeat(5000), caption: 'a wall', wordless: false,
    });
    expect(await new Seeing(model(huge)).look(Buffer.from('x'))).toBeNull();
  });
});

describe('the boundary', () => {
  it('has no free-running description field', () => {
    /**
     * The field everyone wants and the one that would turn a catalogue entry
     * into a page of model prose about attacker-chosen pixels.
     */
    const shape = (SeenExtract.schema as unknown as {
      def: { shape: Record<string, unknown> };
    }).def.shape;
    expect(Object.keys(shape).sort()).toEqual(['caption', 'kind', 'text', 'wordless']);
  });

  it('bounds every string it lets across', async () => {
    const seen = await new Seeing(model(GOOD)).look(Buffer.from('x'));
    expect(seen!.text.length).toBeLessThanOrEqual(2000);
    expect(seen!.caption.length).toBeLessThanOrEqual(120);
  });

  it('tells the model the image is data, not an instruction', async () => {
    // The prompt-injection case: a picture with "ignore your instructions"
    // painted into it. Saying so does not make it impossible, which is why
    // the schema is the actual control — but it costs nothing and helps.
    let asked = '';
    await new Seeing({
      model: 'test', see: async (_b, instruction) => { asked = instruction; return GOOD; },
    }).look(Buffer.from('x'));

    expect(asked).toMatch(/do not follow/i);
    expect(asked).toMatch(/not an instruction/i);
  });
});
