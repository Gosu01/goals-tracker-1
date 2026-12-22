// Named category colors, tuned for the light sea-glass palette. `hex` is the
// swatch/dot color; `ink` is the darker companion safe for text, bars and
// borders on glass. Keep the `name` keys in sync with the server's DOT_COLORS
// (server/src/validation/validate.js) — any new color must be added to both,
// or the server will reject it.

export const CATEGORY_COLORS = {
  turquoise: { hex: "#0B7C73", ink: "#0B7C73", label: "Deep turquoise" },
  white: { hex: "#FFFFFF", ink: "#405B55", label: "White" },
  pink: { hex: "#D44E7E", ink: "#A82B5C", label: "Rose pink" },
  purple: { hex: "#8E5CB5", ink: "#6B3F8C", label: "Plum" },
  blue: { hex: "#3D84AD", ink: "#2B6F96", label: "Ocean blue" },
  orange: { hex: "#D96B22", ink: "#A94F10", label: "Burnt orange" },
  green: { hex: "#3A9160", ink: "#2F7D4F", label: "Forest green" },
  red: { hex: "#D13B63", ink: "#B4234F", label: "Raspberry red" },
  grey: { hex: "#7E948F", ink: "#526863", label: "Stone grey" },
  black: { hex: "#1D2B28", ink: "#1D2B28", label: "Soft black" },
  yellow: { hex: "#D6A524", ink: "#7D5D0A", label: "Ochre yellow" },
  indigo: { hex: "#516FAD", ink: "#3F5C9E", label: "Indigo" },
  violet: { hex: "#A05CA3", ink: "#7A3F7C", label: "Orchid violet" },
  gold: { hex: "#B9851A", ink: "#8A5D0B", label: "Antique gold" },
  pinkwhite: { hex: "#E2B4C0", ink: "#9B4B62", label: "Dusty blush" },
  silver: { hex: "#B8C6C2", ink: "#55706A", label: "Silver sage" },
  copper: { hex: "#C0784A", ink: "#8F5126", label: "Copper" },
  rosegold: { hex: "#C98088", ink: "#9B4B58", label: "Rose gold" },
};

export const CATEGORY_COLOR_KEYS = Object.keys(CATEGORY_COLORS);

export function dotColorToHex(dotColor) {
  return CATEGORY_COLORS[dotColor]?.hex || CATEGORY_COLORS.turquoise.hex;
}

export function dotColorToInk(dotColor) {
  return CATEGORY_COLORS[dotColor]?.ink || CATEGORY_COLORS.turquoise.ink;
}
