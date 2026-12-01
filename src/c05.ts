import { emptyRack, type Game, type Position } from './model';

export const c05Room = { width: 11, depth: 8.5 };
export type PlanBox = readonly [west: number, north: number, east: number, south: number];

export const c05Plan = {
  counter: [
    [3.20, 3.10, 8.65, 3.75],
    [8.00, 1.45, 8.65, 3.10],
  ] satisfies PlanBox[],
  table: [1.50, 0.60, 2.90, 1.20] as PlanBox,
  waiting: [2.85, 5.55, 4.10, 7.25] as PlanBox,
  entrance: [4.60, 6.40] as const,
};

// The plan starts at the northwest corner. World +x points east, +z south.
export function planPoint(x: number, south: number, height = 0): [number, number, number] {
  return [x, height, south];
}

export const c05Racks = [
  { id: 'OTC-01', zone: 'OTC', bounds: [7.00, 8.10, 8.20, 8.50], degrees: 180 },
  { id: 'OTC-02', zone: 'OTC', bounds: [0.65, 3.95, 1.05, 5.15], degrees: 90 },
  { id: 'OTC-03', zone: 'OTC', bounds: [0.65, 6.05, 1.05, 7.25], degrees: 90 },
  { id: 'OTC-04', zone: 'OTC', bounds: [9.95, 4.60, 10.35, 5.80], degrees: -90 },
  { id: 'OTC-05', zone: 'OTC', bounds: [9.95, 6.70, 10.35, 7.90], degrees: -90 },
  { id: 'RX-01', zone: 'RX', bounds: [3.20, 0.55, 4.40, 0.95], degrees: 0 },
  { id: 'RX-02', zone: 'RX', bounds: [5.00, 0.55, 6.20, 0.95], degrees: 0 },
  { id: 'RX-03', zone: 'RX', bounds: [6.80, 0.55, 8.00, 0.95], degrees: 0 },
] as const satisfies ReadonlyArray<Pick<Position, 'id' | 'zone' | 'degrees'> & { bounds: PlanBox }>;

export const c05Positions: readonly Position[] = c05Racks.map(({ id, zone, bounds, degrees }) => {
  const [west, north, east, south] = bounds;
  const [x, , z] = planPoint((west + east) / 2, (north + south) / 2);
  return { id, zone, degrees, x, z };
});

export const c05View = {
  overview: [0.7, 11.3, 16.1],
  entrance: [5.5, 4.4, 17.3],
  target: [5.5, 0.55, 4.25],
  minAspect: 1.50,
} as const;

export function activateC05(game: Game): Game {
  const present = new Set(game.racks.map(({ id }) => id));
  return {
    ...game,
    layout: 'c05',
    racks: [...game.racks, ...c05Positions.filter(({ id }) => !present.has(id)).map(({ id }) => emptyRack(id))],
  };
}
