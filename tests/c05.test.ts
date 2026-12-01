import { expect, test } from 'vitest';
import { c05Plan, c05Positions, c05Racks, c05View, activateC05 } from '../src/c05';
import { addRack, emptyRack, positions, shelf, snapshot, type Game } from '../src/model';

test('C-05 mounts the approved footprints with OTC01 north-facing and right of the entrance', () => {
  for (const position of c05Positions) {
    const [west, north, east, south] = c05Racks.find(({ id }) => id === position.id)!.bounds;
    const side = Math.abs(position.degrees) === 90;
    const hx = (side ? shelf.depth : shelf.width) / 2;
    const hz = (side ? shelf.width : shelf.depth) / 2;
    expect(position.x - hx).toBeCloseTo(west);
    expect(position.x + hx).toBeCloseTo(east);
    expect(position.z - hz).toBeCloseTo(north);
    expect(position.z + hz).toBeCloseTo(south);
  }
  const otc01 = c05Positions[0];
  expect(otc01.degrees).toBe(180);
  expect(otc01.x - shelf.width / 2).toBeGreaterThan(c05Plan.entrance[1]);
  expect(c05View.entrance[2]).toBeGreaterThan(otc01.z);
});

test('switching a seven-rack game preserves rack IDs and slots and adds only the empty RX-03', () => {
  const legacy: Game = { catalog: [], racks: positions.map(({ id }) => emptyRack(id)) };
  legacy.racks[0].name = '原藥架';
  legacy.racks[0].items[9] = 'existing-id';
  const active = activateC05(legacy);
  expect(active.racks.slice(0, 7)).toEqual(legacy.racks);
  expect(active.racks[7]).toEqual(emptyRack('RX-03'));
  expect(activateC05(active).racks).toEqual(active.racks);
  expect(addRack(legacy, 'RX-03')).toBe(legacy);
  expect(snapshot(legacy)).not.toHaveProperty('layout');
  expect(snapshot(active)).toHaveProperty('layout', 'c05');
  expect(snapshot({ ...active, layout: 'legacy' }).racks).toEqual(active.racks);
});
