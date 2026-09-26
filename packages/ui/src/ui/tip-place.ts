/**
 * Where a tooltip goes (owner report, round 3).
 *
 * Every one was drawn above its control by CSS alone, inside the page, so
 * near the top of a screen it went under the top bar. It is drawn over
 * everything now and placed against the window and the bar: on the side
 * asked for when that has room, on the other when it does not, and never
 * past either edge.
 */
export interface Box { left: number; top: number; right: number; bottom: number; width: number; height: number }

const GAP = 8;
const EDGE = 8;

export function placeTip(
  host: Box,
  bubble: { width: number; height: number },
  view: { width: number; height: number; ceiling: number },
  prefer: 'top' | 'bottom',
): { side: 'top' | 'bottom'; top: number; left: number } {
  const above = host.top - GAP - bubble.height >= view.ceiling;
  const below = host.bottom + GAP + bubble.height <= view.height - EDGE;
  const side = prefer === 'top' ? (above || !below ? 'top' : 'bottom') : (below || !above ? 'bottom' : 'top');
  const top = side === 'top' ? host.top - GAP - bubble.height : host.bottom + GAP;
  const centred = host.left + host.width / 2 - bubble.width / 2;
  const left = Math.max(EDGE, Math.min(centred, view.width - bubble.width - EDGE));
  return { side, top, left };
}
