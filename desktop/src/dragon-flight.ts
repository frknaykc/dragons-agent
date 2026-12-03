// Coordinates in each silhouette are measured in grid cells, nose toward +x.
// Rasterize spans into the wave field; no extra canvas, sprites or per-cell path tests.
type Vertex = readonly [number, number];
const wing: readonly Vertex[] = [[2, 0.5], [4, 4], [5, 7], [2, 10], [-4, 14], [-2, 10], [-3, 8], [-6, 9], [-4, 6], [-5, 4.8], [-7, 5], [-4, 2], [-1, 0.5]];
const body: readonly Vertex[] = [[-5, 0], [-3, -1.4], [0, -1.8], [3, -1.2], [5.8, -0.8], [5, -2.5], [7.5, -1.6], [9, -1.2], [11, -0.7], [10.6, 0.7], [8.3, 1.5], [6, 2.6], [6.6, 1], [4.5, 0.8], [2, 1.6], [-1, 1.8], [-4, 1.1]];

// Separate territories and flight signatures: broad glide, climbing S, banking dive,
// low figure-eight, tight thermal. Periods and wing cadences are independent.
const flights = [
  { x: .48, y: .19, rx: .21, ry: .065, rate: .14, phase: -.5, lobes: 1, beat: 2.2, fold: .17, size: 1.04 },
  { x: .82, y: .45, rx: .075, ry: .23, rate: -.20, phase: .7, lobes: 2, beat: 4.3, fold: .43, size: .91 },
  { x: .40, y: .72, rx: .19, ry: .13, rate: .18, phase: 2.2, lobes: 1, beat: 3.1, fold: .34, size: .96 },
  { x: .72, y: .84, rx: .13, ry: .055, rate: -.16, phase: -1, lobes: 2, beat: 3.7, fold: .29, size: .86 },
  { x: .18, y: .43, rx: .06, ry: .12, rate: .26, phase: 1.4, lobes: 1, beat: 2.7, fold: .23, size: .94 },
];

export function dragonField(columns: number, rows: number, width: number, time: number, cells: Uint8Array): void {
  cells.fill(0);
  const count = width < 900 ? 3 : width < 1440 ? 4 : 5;
  const poses = flights.slice(0, count).map(f => {
    const a = time * f.rate + f.phase;
    const cx = columns * (f.x + f.rx * Math.sin(a));
    const cy = rows * (f.y + f.ry * Math.cos(f.lobes * a + .4));
    return { f, a, cx, cy };
  });
  // Steer neighbouring tracks apart smoothly; no simulation state to jump on resume.
  const clearance = Math.min(29, rows * .34, columns * .23);
  for (const pose of poses) {
    const { f, a } = pose;
    let { cx, cy } = pose;
    for (const other of poses) {
      if (other === pose) continue;
      const dx = pose.cx - other.cx, dy = pose.cy - other.cy;
      const distance = Math.hypot(dx, dy);
      if (distance >= clearance) continue;
      const nudge = .5 * (clearance - distance) / Math.max(1, distance);
      cx += dx * nudge; cy += dy * nudge;
    }
    const heading = (angle: number) => Math.atan2(-rows * f.ry * f.rate * f.lobes * Math.sin(f.lobes * angle + .4), columns * f.rx * f.rate * Math.cos(angle));
    const angle = heading(a);
    const scale = f.size * Math.min(1.25, Math.max(.75, rows / 70));
    const co = Math.cos(angle) * scale, si = Math.sin(angle) * scale;
    const fill = (points: readonly Vertex[], ink: number) => {
      const outline = points.map(([x, y]) => [cx + co*x - si*y, cy + si*x + co*y] as const);
      const ys = outline.map(p => p[1]);
      const end = Math.min(rows, Math.ceil(Math.max(...ys) - .5));
      const cuts: number[] = [];
      for (let row = Math.max(0, Math.ceil(Math.min(...ys) - .5)); row < end; row++) {
        const y = row + .5;
        cuts.length = 0;
        for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
          const [x1, y1] = outline[j]!, [x2, y2] = outline[i]!;
          if ((y1 > y) !== (y2 > y)) cuts.push(x1 + (y - y1) * (x2 - x1) / (y2 - y1));
        }
        cuts.sort((l, r) => l - r);
        for (let k = 0; k + 1 < cuts.length; k += 2) {
          const start = Math.max(0, Math.ceil(cuts[k]! - .5));
          const stop = Math.min(columns, Math.ceil(cuts[k+1]! - .5));
          for (let x = start; x < stop; x++) {
            const i = row * columns + x;
            cells[i] = Math.max(cells[i]!, ink);
          }
        }
      }
    };
    const stroke = (.5 - .5 * Math.cos(time * f.beat + f.phase)) * f.fold;
    for (const side of [-1, 1]) {
      const spread = (1 - stroke) * (1 + side * .12 * Math.sin(a));
      const project = ([x, y]: Vertex): Vertex => [x - stroke * y * .65, side * y * spread];
      fill(wing.map(project), 11);
      fill(([[2, .5], [5, 7], [-4, 14], [3.7, 7], [1, 1]] as Vertex[]).map(project), 16);
    }
    const left: Vertex[] = [], right: Vertex[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, lag = angle - heading(a - f.rate * 2 * t);
      const y = t * (2.8 * Math.sin(time * f.beat * .4 - 3.8*t + f.phase) + 4 * Math.sin(lag));
      const half = 1.4 - 1.1*t;
      left.push([-3 - 12*t, y - half]); right.push([-3 - 12*t, y + half]);
    }
    fill(left.concat(right.reverse()), 16);
    fill(body, 16);
  }
}
