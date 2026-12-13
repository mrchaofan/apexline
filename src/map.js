const segments = [
  [0, '起终点直道'],
  [184, 'La Source'],
  [346, 'Eau Rouge 直道'],
  [830, 'Eau Rouge'],
  [972, 'Raidillon'],
  [1190, 'Kemmel 直道'],
  [2150, 'Les Combes'],
  [2410, 'Malmedy'],
  [2695, 'Bruxelles'],
  [3000, 'Speaker’s Corner'],
  [3460, 'Pouhon'],
  [3940, 'Fagnes'],
  [4400, 'Campus'],
  [4690, 'Stavelot'],
  [5100, 'Paul Frère'],
  [5480, 'Courbe du Parc'],
  [5890, 'Blanchimont'],
  [6380, 'Bus Stop'],
  [6800, '起终点直道'],
];
export function cornerAt(distance) {
  let name = segments[0][1];
  for (const [start, label] of segments) {
    if (distance < start) break;
    name = label;
  }
  return name;
}
