import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Modal } from '../src/ui/Modal.js';

/**
 * One modal for a task that interrupts the page (owner report, round 3):
 * Change with AI opened as a strip under the canvas.
 */
describe('a modal', () => {
  it('is a labelled dialog with its title, a way to close it, and what it holds', () => {
    const html = renderToStaticMarkup(<Modal title="Change with AI" onClose={() => {}}><p>inside</p></Modal>);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Change with AI"');
    expect(html).toContain('clp-modal__title');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('<p>inside</p>');
  });

  it('comes in a wide size for a longer task', () => {
    expect(renderToStaticMarkup(<Modal title="x" size="lg" onClose={() => {}}>y</Modal>)).toContain('clp-modal--lg');
  });
});
