// Fonts bundled with the app (SIL Open Font License, from @fontsource). Copied to public/fonts by scripts/copy-fonts.mjs
export const FONTS = [
  { family: 'Inter', pkg: 'inter', weights: [400, 600, 700, 900], group: 'sans' },
  { family: 'Montserrat', pkg: 'montserrat', weights: [400, 700, 900], group: 'sans' },
  { family: 'Poppins', pkg: 'poppins', weights: [400, 700, 900], group: 'sans' },
  { family: 'Space Grotesk', pkg: 'space-grotesk', weights: [400, 700], group: 'sans' },
  { family: 'Archivo Black', pkg: 'archivo-black', weights: [400], group: 'display' },
  { family: 'Oswald', pkg: 'oswald', weights: [400, 700], group: 'display' },
  { family: 'Bebas Neue', pkg: 'bebas-neue', weights: [400], group: 'display' },
  { family: 'Anton', pkg: 'anton', weights: [400], group: 'display' },
  { family: 'Rubik Mono One', pkg: 'rubik-mono-one', weights: [400], group: 'display' },
  { family: 'Bangers', pkg: 'bangers', weights: [400], group: 'display' },
  { family: 'Playfair Display', pkg: 'playfair-display', weights: [400, 700], group: 'serif' },
  { family: 'Roboto Slab', pkg: 'roboto-slab', weights: [400, 700], group: 'serif' },
  { family: 'Permanent Marker', pkg: 'permanent-marker', weights: [400], group: 'script' },
  { family: 'Pacifico', pkg: 'pacifico', weights: [400], group: 'script' },
  { family: 'Lobster', pkg: 'lobster', weights: [400], group: 'script' },
  { family: 'Caveat', pkg: 'caveat', weights: [400, 700], group: 'script' },
  { family: 'UnifrakturMaguntia', pkg: 'unifrakturmaguntia', weights: [400], group: 'gothic' },
  { family: 'Pirata One', pkg: 'pirata-one', weights: [400], group: 'gothic' },
];
export const fontFile = (f, w, ext = 'woff2') => `fonts/${f.pkg}-latin-${w}-normal.${ext}`;
