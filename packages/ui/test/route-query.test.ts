import { describe, it, expect } from 'vitest';
import { currentRoute } from '../src/nav.js';

/**
 * The query string was stripped before the view saw it, so every link that
 * carried options into the workflow page (?run=1, ?runs=1, new?name=)
 * landed without them (UI audit).
 */
describe('a route keeps its query', () => {
  it('passes the query to the view that owns it', () => {
    expect(currentRoute('#/workflows/demo?run=1')).toEqual({ view: 'workflows', id: 'demo', query: 'run=1' });
    expect(currentRoute('#/workflows/new?name=pc-temp')).toEqual({ view: 'workflows', id: 'new', query: 'name=pc-temp' });
    expect(currentRoute('#/workflows')).toEqual({ view: 'workflows', id: null, query: null });
  });
});
