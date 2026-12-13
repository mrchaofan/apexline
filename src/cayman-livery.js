const primaries = [
  ['cobalt', 0x175acc],
  ['carmine', 0xc51d37],
  ['jade', 0x008164],
  ['tangerine', 0xed6021],
];
const secondaries = [['gold', 0xffc72d], ['ice', 0x61d4e7]];
const assets = (import.meta.env?.BASE_URL ?? '/') + 'assets/';
export const GRID_PREVIEW_URL = assets + 'grid-preview.webp';
export const CAYMAN_ATLAS_URL = assets + 'cayman-gt4-views.webp';

export const CAYMAN_LIVERIES = primaries.flatMap(([bodyTrim, primary]) =>
  secondaries.map(([wingTrim, secondary]) => {
    const id = bodyTrim + '-' + wingTrim;
    return {
      id, primary, secondary,
      previewOverlayUrl: id === 'cobalt-gold' ? null : assets + 'cayman/' + id + '-grid.webp',
      atlasOverlayUrl: id === 'cobalt-gold' ? null : assets + 'cayman/' + id + '.webp',
    };
  }),
);

export const DEFAULT_LIVERY = CAYMAN_LIVERIES[0];

export function chooseCaymanLivery(previousId) {
  const choices = CAYMAN_LIVERIES.filter(livery => livery.id !== previousId);
  return choices[Math.floor(Math.random() * choices.length)];
}
