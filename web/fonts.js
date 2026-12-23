// Fonts bundled with musth. All are SIL Open Font License 1.1; each folder
// holds the TTF and its OFL.txt. muOS 2606.0 loads TTF directly from
// font/default.ttf in a theme, so no conversion is needed.
// To add a font: put the static (not variable) TTF and its licence in
// web/fonts/<id>/ and add a line here.

export const FONTS = [
  { id: 'atkinson', name: 'Atkinson Hyperlegible', file: 'AtkinsonHyperlegible-Regular.ttf' },
  { id: 'atkinson-bold', name: 'Atkinson Hyperlegible Bold', file: 'AtkinsonHyperlegible-Bold.ttf' },
  { id: 'lato', name: 'Lato', file: 'Lato-Regular.ttf' },
  { id: 'crimson', name: 'Crimson Text SemiBold', file: 'CrimsonText-SemiBold.ttf' },
  { id: 'space-mono', name: 'Space Mono', file: 'SpaceMono-Regular.ttf' },
  { id: 'archivo-black', name: 'Archivo Black', file: 'ArchivoBlack-Regular.ttf' },
  { id: 'varela-round', name: 'Varela Round', file: 'VarelaRound-Regular.ttf' },
];

export function fontById(id) {
  return FONTS.find((f) => f.id === id) || FONTS[0];
}
