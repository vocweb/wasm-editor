const channels = [0, 51, 102, 153, 204, 255] as const;
const classicColors: Readonly<Record<string, string>> = {
  '#000000': 'Black', '#c0c0c0': 'Silver', '#808080': 'Gray', '#ffffff': 'White',
  '#800000': 'Maroon', '#ff0000': 'Red', '#800080': 'Purple', '#ff00ff': 'Fuchsia',
  '#008000': 'Green', '#00ff00': 'Lime', '#808000': 'Olive', '#ffff00': 'Yellow',
  '#000080': 'Navy', '#0000ff': 'Blue', '#008080': 'Teal', '#00ffff': 'Aqua',
};
const grayscaleSteps = 32;
const hueNames = ['Red', 'Orange', 'Yellow', 'Chartreuse', 'Green', 'Spring green', 'Cyan', 'Azure', 'Blue', 'Violet', 'Magenta', 'Rose'] as const;

function hex(red: number, green: number, blue: number): string {
  return `#${[red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
}
function colorName(red: number, green: number, blue: number): string {
  const value = hex(red, green, blue);
  if (classicColors[value]) return classicColors[value];
  const max = Math.max(red, green, blue); const min = Math.min(red, green, blue);
  if (max === min) return `Gray ${Math.round(max / 255 * 100)}%`;
  const delta = max - min; const lightness = (max + min) / 510;
  const saturation = delta / (255 - Math.abs(max + min - 255));
  const sector = max === red ? (green - blue) / delta : max === green ? (blue - red) / delta + 2 : (red - green) / delta + 4;
  const hue = ((sector * 60) + 360) % 360;
  const tone = lightness <= 0.25 ? 'Dark' : lightness >= 0.8 ? 'Pale' : lightness >= 0.6 ? 'Light' : 'Medium';
  return `${tone}${saturation < 0.5 ? ' muted' : ''} ${hueNames[Math.round(hue / 30) % hueNames.length]!.toLowerCase()}`;
}

const entries: { readonly value: string; readonly name: string }[] = [];
for (const [value, name] of Object.entries(classicColors)) entries.push({ value, name });
for (const red of channels) for (const green of channels) for (const blue of channels) {
  const value = hex(red, green, blue);
  if (!classicColors[value]) entries.push({ value, name: colorName(red, green, blue) });
}
for (let step = 1; step <= grayscaleSteps; step++) {
  const channel = Math.round(255 * step / (grayscaleSteps + 1));
  entries.push({ value: hex(channel, channel, channel), name: colorName(channel, channel, channel) });
}
export const colorPalette: readonly { readonly value: string; readonly name: string }[] = Object.freeze(entries.map(entry => Object.freeze(entry)));
export const colorValues: readonly string[] = Object.freeze(colorPalette.map(entry => entry.value));
export const backgroundColorValues: readonly string[] = Object.freeze(['transparent', ...colorValues]);
const namedValues: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(classicColors).map(([value, name]) => [name.toLowerCase(), value]));
export function normalizeColorValue(value: string): string {
  const normalized = value.toLowerCase();
  return namedValues[normalized] ?? normalized;
}
