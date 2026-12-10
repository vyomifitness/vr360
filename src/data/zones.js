export const ZONES = [
  {
    id: 'wall',
    name: 'Feature Wall',
    shortName: 'Feature Wall',
    subtitle: 'VYOMI Crest Gallery & Main Entrance',
    initialYaw: -12,
    nextZone: 'reception',
  },
  {
    id: 'reception',
    name: 'Reception',
    shortName: 'Reception',
    subtitle: 'Grand Arrival Desk & Lobby · 15,000 sq. ft.',
    initialYaw: 32,
    nextZone: 'sofa-area',
  },
  {
    id: 'sofa-area',
    name: 'Lounge Area',
    shortName: 'Lounge',
    subtitle: 'Signature Velvet Lounge & Fitness Showcase',
    initialYaw: 0,
    nextZone: 'cabins',
  },
  {
    id: 'cabins',
    name: 'Private Cabins',
    shortName: 'Cabins',
    subtitle: 'Manager & Administrator Consultation Suites',
    initialYaw: 0,
    nextZone: 'strength',
  },
  {
    id: 'strength',
    name: 'Strength Floor',
    shortName: 'Strength',
    subtitle: 'Panatta Biomechanics & Free Weights',
    initialYaw: 0,
    nextZone: 'dumbbells',
  },
  {
    id: 'dumbbells',
    name: 'Dumbbell Section',
    shortName: 'Dumbbells',
    subtitle: 'Free Weights, Benches & Mirror Gallery',
    initialYaw: 0,
    nextZone: 'hyrox',
  },
  {
    id: 'hyrox',
    name: 'HYROX Arena',
    shortName: 'HYROX',
    subtitle: 'Official Conditioning Turf & Sleds',
    initialYaw: 0,
    nextZone: 'pilates',
  },
  {
    id: 'pilates',
    name: 'Pilates Studio',
    shortName: 'Pilates',
    subtitle: 'Reformer Alignment & Core Sanctuary',
    initialYaw: 0,
    nextZone: 'zumba',
  },
  {
    id: 'zumba',
    name: 'Zumba Studio',
    shortName: 'Zumba',
    subtitle: 'Acoustic Rhythm & Movement Floor',
    initialYaw: 0,
    nextZone: 'wellness',
  },
  {
    id: 'wellness',
    name: "Men's Wellness",
    shortName: "Men's Wellness",
    subtitle: 'Steam, Sauna, Ice Bath & Red Light Therapy',
    initialYaw: -15,
    nextZone: 'mens-locker',
  },
  {
    id: 'mens-locker',
    name: "Men's Locker Room",
    shortName: "Men's Locker",
    subtitle: 'Navy & Gold Changing Sanctuary',
    initialYaw: 4,
    nextZone: 'wellness-2',
  },
  {
    id: 'wellness-2',
    name: "Women's Wellness",
    shortName: "Women's Wellness",
    subtitle: '3-in-1 Sauna, Steam & Red Light Cabin · Ice Bath Recovery',
    initialYaw: 20,
    nextZone: 'womens-locker',
  },
  {
    id: 'womens-locker',
    name: "Women's Locker Room",
    shortName: "Women's Locker",
    subtitle: 'Ladies Lockers & Vanity Lounge',
    initialYaw: 28,
    nextZone: 'ladies-dressing',
  },
  {
    id: 'ladies-dressing',
    name: 'Ladies Dressing Area',
    shortName: 'Ladies Dressing',
    subtitle: 'Towels, Toiletries & Mirror Dressing Lounge',
    initialYaw: 0,
    nextZone: 'wall',
  },
];

export const ZONE_MAP = Object.fromEntries(ZONES.map((z) => [z.id, z]));

/**
 * Floor-level Matterport-style "Step" rings, one per doorway / room entrance.
 *
 * Each ring is placed on the floor exactly where the entrance threshold appears in the
 * panorama, so it reads as "walk through this door" rather than floating mid-room.
 *
 *   angleDeg: horizontal direction of the doorway.
 *             Matches <a-sky rotation="0 -90 0">: angleDeg = (0.5 - u) * 360,
 *             where u is the horizontal image position [0..1].
 *   pitchDeg: how far below the horizon the door threshold (floor line) sits in the
 *             panorama: pitchDeg = (v - 0.5) * 180, where v is the vertical image position.
 *             The ring's floor distance is derived from it (eye height / tan(pitch)),
 *             and the ring is scaled with distance so it keeps the same on-screen size.
 */
export const HOTSPOTS_BY_ZONE = {
  wall: [
    { target: 'reception', label: 'Next · Reception', angleDeg: -118, pitchDeg: 22 },
    { target: 'mens-locker', label: "Men's Locker", angleDeg: -160, pitchDeg: 18 },
    { target: 'strength', label: 'Strength Floor', angleDeg: 150, pitchDeg: 30 },
  ],
  reception: [
    { target: 'sofa-area', label: 'Next · Lounge Area', angleDeg: 140, pitchDeg: 30 },
    { target: 'strength', label: 'Strength Floor', angleDeg: -50, pitchDeg: 13 },
    { target: 'cabins', label: 'Private Cabins', angleDeg: -100, pitchDeg: 21 },
    { target: 'wellness', label: "Men's Wellness", angleDeg: -160, pitchDeg: 18 },
    { target: 'wall', label: 'Feature Wall', angleDeg: 165, pitchDeg: 14 },
  ],
  // New lounge panorama: reception desk behind-left, consultation cabins right, corridor far right
  'sofa-area': [
    { target: 'reception', label: 'Back to Reception', angleDeg: 140, pitchDeg: 22 },
    { target: 'cabins', label: 'Next · Private Cabins', angleDeg: -104, pitchDeg: 22 },
    { target: 'strength', label: 'Strength Floor', angleDeg: -157, pitchDeg: 12 },
  ],
  cabins: [
    { target: 'reception', label: 'Back to Reception', angleDeg: 150, pitchDeg: 22 },
    { target: 'pilates', label: 'Pilates Studio', angleDeg: 80, pitchDeg: 20 },
    { target: 'wall', label: 'Feature Wall', angleDeg: -95, pitchDeg: 18 },
    { target: 'strength', label: 'Next · Strength Floor', angleDeg: -140, pitchDeg: 24 },
  ],
  strength: [
    { target: 'dumbbells', label: 'Next · Dumbbell Section', angleDeg: 95, pitchDeg: 16 },
    { target: 'hyrox', label: 'HYROX Arena', angleDeg: 0, pitchDeg: 12 },
    { target: 'reception', label: 'Back to Reception', angleDeg: -160, pitchDeg: 18 },
  ],
  dumbbells: [
    { target: 'strength', label: 'Strength Floor', angleDeg: 95, pitchDeg: 54 },
    { target: 'hyrox', label: 'Next · HYROX Arena', angleDeg: -95, pitchDeg: 54 },
    { target: 'reception', label: 'Back to Reception', angleDeg: 180, pitchDeg: 54 },
  ],
  hyrox: [
    { target: 'pilates', label: 'Next · Pilates Studio', angleDeg: -55, pitchDeg: 11 },
    { target: 'strength', label: 'Strength Floor', angleDeg: 140, pitchDeg: 14 },
    { target: 'reception', label: 'Back to Reception', angleDeg: -165, pitchDeg: 24 },
  ],
  pilates: [
    { target: 'reception', label: 'Back to Reception', angleDeg: 84, pitchDeg: 11 },
    { target: 'zumba', label: 'Next · Zumba Studio', angleDeg: -170, pitchDeg: 30 },
  ],
  zumba: [
    { target: 'pilates', label: 'Pilates Studio', angleDeg: 171, pitchDeg: 33 },
    { target: 'reception', label: 'Back to Reception', angleDeg: 130, pitchDeg: 40 },
    { target: 'wellness', label: "Next · Men's Wellness", angleDeg: 104, pitchDeg: 38 },
  ],
  wellness: [
    { target: 'reception', label: 'Back to Reception', angleDeg: 66, pitchDeg: 16 },
    { target: 'mens-locker', label: "Next · Men's Locker", angleDeg: -172, pitchDeg: 40 },
  ],
  'mens-locker': [
    { target: 'reception', label: 'Back to Reception', angleDeg: 150, pitchDeg: 30 },
    { target: 'wellness-2', label: "Next · Women's Wellness", angleDeg: -156, pitchDeg: 27 },
    { target: 'womens-locker', label: "Women's Locker", angleDeg: -170, pitchDeg: 16 },
  ],
  // New Lady's Wellness panorama: corridors open behind on both sides of the seam
  'wellness-2': [
    { target: 'womens-locker', label: "Next · Women's Locker", angleDeg: -168, pitchDeg: 14 },
    { target: 'mens-locker', label: "Back to Men's Locker", angleDeg: 170, pitchDeg: 14 },
  ],
  'womens-locker': [
    { target: 'reception', label: 'Back to Reception', angleDeg: 8, pitchDeg: 26 },
    { target: 'ladies-dressing', label: 'Next · Ladies Dressing Area', angleDeg: 52, pitchDeg: 20 },
  ],
  // Ladies Dressing Area (360 rebuilt from a wide photo): "Wellness Zone" exit on the mirror wall
  'ladies-dressing': [
    { target: 'wellness-2', label: "Women's Wellness", angleDeg: -54, pitchDeg: 20 },
    { target: 'womens-locker', label: "Back to Women's Locker", angleDeg: 180, pitchDeg: 34 },
    { target: 'wall', label: 'Next · Feature Wall', angleDeg: 140, pitchDeg: 32 },
  ],
};
