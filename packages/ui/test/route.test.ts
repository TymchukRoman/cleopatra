import { describe, it, expect } from 'vitest';
import { currentRoute } from '../src/nav.js';

/**
 * The hash router, and the one thing it must not do: strip a query string into
 * the destination name, so a link that carries one silently lands on Home.
 * Silently is the problem: it looks like the link worked.
 */

describe('routing a hash', () => {
  it('routes an ordinary destination', () => {
    expect(currentRoute('#/todos').view).toBe('todos');
    expect(currentRoute('#/library').view).toBe('library');
  });

  it('keeps the id segment when there is one', () => {
    expect(currentRoute('#/chat/abc123')).toEqual({ view: 'chat', id: 'abc123', query: null });
  });

  it('handles an id and a query together', () => {
    expect(currentRoute('#/chat/abc123?from=share')).toEqual({ view: 'chat', id: 'abc123', query: 'from=share' });
  });

  it('strips a query string before matching the destination', () => {
    expect(currentRoute('#/todos?text=hello').view).toBe('todos');
  });

  it('falls back to Home for something that is not a destination', () => {
    expect(currentRoute('#/nowhere').view).toBe('home');
    expect(currentRoute('').view).toBe('home');
  });
});
