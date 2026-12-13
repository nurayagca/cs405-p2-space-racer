// CS405 Project 2 · Space Racer — collision tests, written by hand (no physics engine; handout Section 2).

// Two spheres touch when the distance between their centres is less than the sum of their radii:
//   |c1 − c2| < r1 + r2.   Compared squared, to avoid the square root.
export function spheresOverlap(c1, r1, c2, r2) {
  const R = r1 + r2;
  return c1.distanceToSquared(c2) < R * R;
}

// Does the SEGMENT p0 → p1 (where a laser bolt travelled during this frame) touch the sphere (c, r)?
// Testing only the bolt's current position would miss a rock that the bolt jumped over between frames:
// at 450 m/s and 60 Hz a bolt moves 7.5 m per frame, more than a small asteroid's diameter.
//
// Points on the segment: p(s) = p0 + s·d, d = p1 − p0, s ∈ [0, 1].   |p(s) − c|² = r² gives a quadratic
//   (d·d) s² + 2 (m·d) s + (m·m − r²) = 0,   m = p0 − c
// i.e. a s² + 2 b s + k = 0. If p0 is already inside (k ≤ 0) it is a hit. Otherwise there is a hit when the
// discriminant b² − a k ≥ 0 and the first root s = (−b − √(b² − a k)) / a lies in [0, 1].
// Returns s of the first contact (0 … 1), or −1 for no hit.
export function segmentSphere(p0, p1, c, r) {
  const dx = p1.x - p0.x, dy = p1.y - p0.y, dz = p1.z - p0.z;
  const mx = p0.x - c.x, my = p0.y - c.y, mz = p0.z - c.z;
  const a = dx * dx + dy * dy + dz * dz;
  const b = mx * dx + my * dy + mz * dz;
  const k = mx * mx + my * my + mz * mz - r * r;
  if (k <= 0) return 0;                       // the segment starts inside the sphere
  if (b > 0 || a === 0) return -1;            // moving away from the centre (or not moving)
  const disc = b * b - a * k;
  if (disc < 0) return -1;                    // the line misses the sphere
  const s = (-b - Math.sqrt(disc)) / a;
  return s <= 1 ? s : -1;                     // the hit is beyond p1: not in this frame
}
