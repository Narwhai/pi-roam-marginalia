/** How the manuscript looks on this device. Nothing here ever changes a character of it. */
export const fonts = {
  literata: {
    name: "Literata",
    about: "A warm serif made for reading on screens",
    stack: `"Marginalia Literata", Charter, Georgia, serif`,
    // Average width of a character, so that a line holds as many of them in every font.
    em: 0.4727,
  },
  source: {
    name: "Source Serif",
    about: "Crisp and neutral",
    stack: `"Marginalia Source Serif", Charter, Georgia, serif`,
    em: 0.4774,
  },
  quattro: {
    name: "iA Writer Quattro",
    about: "Close to a typewriter, for drafting",
    stack: `"Marginalia Quattro", ui-monospace, monospace`,
    em: 0.5427,
  },
  atkinson: {
    name: "Atkinson Hyperlegible",
    about: "A very clear sans-serif",
    stack: `"Marginalia Atkinson", system-ui, sans-serif`,
    em: 0.4427,
  },
} as const;
/** Characters on a full line. */
export const widths = { narrow: 56, medium: 66, wide: 80 } as const;
export const spacings = { close: 1.5, normal: 1.68, airy: 1.9 } as const;
/** Light or dark; `auto` is whatever Pi shows. */
export const schemes = { auto: "Same as Pi", light: "Light", dark: "Dark" } as const;
export const sizes = { min: 15, max: 30 };
export type Look = {
  font: keyof typeof fonts;
  size: number;
  width: keyof typeof widths;
  spacing: keyof typeof spacings;
  scheme: keyof typeof schemes;
  /** In focus mode: fade all but the paragraph being written, and keep its line at one height. */
  dim: boolean;
  steady: boolean;
};
export const defaultLook: Look = {
  font: "literata",
  size: 20,
  width: "medium",
  spacing: "normal",
  scheme: "auto",
  dim: true,
  steady: true,
};
/** A look as stored, with anything unknown replaced. */
export function lookOf(stored: string): Look {
  let value: Partial<Record<keyof Look, unknown>> = {};
  try {
    value = JSON.parse(stored) ?? {};
  } catch {
    /* none stored yet */
  }
  const one = <T extends object>(of: T, v: unknown, or: keyof T) =>
    typeof v === "string" && Object.hasOwn(of, v) ? (v as keyof T) : or;
  const { font, size, width, spacing, scheme, dim, steady } = value;
  return {
    font: one(fonts, font, defaultLook.font),
    size:
      typeof size === "number" && size >= sizes.min && size <= sizes.max
        ? Math.round(size)
        : defaultLook.size,
    width: one(widths, width, defaultLook.width),
    spacing: one(spacings, spacing, defaultLook.spacing),
    scheme: one(schemes, scheme, defaultLook.scheme),
    dim: dim !== false,
    steady: steady !== false,
  };
}
/** For the element all of the app is in. */
export const schemeOf = ({ scheme }: Look): React.CSSProperties =>
  scheme === "auto" ? {} : { colorScheme: scheme };
export const styleOf = ({ font, size, width, spacing, scheme }: Look) =>
  ({
    ...(scheme === "auto" ? {} : { colorScheme: scheme }),
    "--mg-type-font": fonts[font].stack,
    "--mg-type-size": `${size}px`,
    "--mg-type-lines": String(spacings[spacing]),
    "--mg-measure": `${Math.round(widths[width] * fonts[font].em * size)}px`,
  }) as React.CSSProperties;

const latin =
  "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD";
const latinExt =
  "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF";
const variable = (family: string, file: string, weight: string) =>
  (["normal", "italic"] as const).flatMap((style) => [
    { family, style, weight, range: latin, file: `${file}-latin-wght-${style}.woff2` },
    { family, style, weight, range: latinExt, file: `${file}-latin-ext-wght-${style}.woff2` },
  ]);
export const faces = [
  ...variable("Marginalia Literata", "literata", "200 900"),
  ...variable("Marginalia Source Serif", "source-serif-4", "200 900"),
  ...variable("Marginalia Atkinson", "atkinson-hyperlegible-next", "200 800"),
  ...(["400", "700"] as const).flatMap((weight) =>
    (["normal", "italic"] as const).map((style) => ({
      family: "Marginalia Quattro",
      style,
      weight,
      range: latin,
      file: `ia-writer-quattro-latin-${weight}-${style}.woff2`,
    })),
  ),
];
/** Where the server gives them out; the number changes with the files, as browsers keep them for good. */
export const fontPath = "/roman.marginalia/fonts/1";
/** Tells the page of the fonts. Each file is fetched when text first needs it. */
export function addFonts() {
  if ([...document.fonts].some((f) => f.family.includes(faces[0].family))) return;
  for (const { family, style, weight, range, file } of faces)
    document.fonts.add(
      new FontFace(family, `url("${fontPath}/${file}") format("woff2")`, {
        style,
        weight,
        unicodeRange: range,
        display: "swap",
      }),
    );
}
