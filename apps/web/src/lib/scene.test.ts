import { NODE_PICTURES, STUDY_NODE_TYPES } from '@bible-artisan/contracts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { clearestRoute, GRID_X, GRID_Y, pictureSrc, wire, wireRoutes } from './scene';

/** A ground point `a` steps along one axis of the grid and `b` along the other. */
const at = (a: number, b: number) => ({ x: (a + b) * GRID_X, y: (a - b) * GRID_Y });

describe('scene pictures', () => {
  it('has a file for every item type and every picture a passage can have', () => {
    const files = [
      ...STUDY_NODE_TYPES.map((type) => pictureSrc(type)),
      ...NODE_PICTURES.map((picture) => pictureSrc('scripture', picture)),
    ];
    expect(files.filter((src) => !existsSync(join(process.cwd(), 'public', src)))).toStrictEqual(
      [],
    );
  });
});

describe('scene wires', () => {
  it('runs straight along an axis, and round a corner (each leg along an axis) otherwise', () => {
    expect(wireRoutes(at(0, 0), at(3, 0))).toStrictEqual([[at(0, 0), at(3, 0)]]);
    const routes = wireRoutes(at(0, 0), at(2, 2));
    expect(routes).toStrictEqual([
      [at(0, 0), at(2, 0), at(2, 2)],
      [at(0, 0), at(0, 2), at(2, 2)],
      [at(0, 0), at(2, 2)],
    ]);
  });

  it('takes the other way round when a block stands on the first', () => {
    expect(clearestRoute(at(0, 0), at(4, 4), [])).toBe(0);
    expect(clearestRoute(at(0, 0), at(4, 4), [at(4, 0)])).toBe(1);
  });

  it('ends outside both blocks, pointing at the one it goes to', () => {
    const drawn = wire({ base: at(0, 0), depth: 32 }, { base: at(4, 0), depth: 32 }, 0);
    expect(drawn.end.x).toBeGreaterThan(0);
    expect(drawn.end.x).toBeLessThan(at(4, 0).x);
    expect(drawn.angle).toBeCloseTo((Math.atan2(GRID_Y, GRID_X) * 180) / Math.PI);
  });
});
