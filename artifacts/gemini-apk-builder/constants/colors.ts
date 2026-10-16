/**
 * Semantic design tokens for the mobile app.
 *
 * These tokens mirror the naming conventions used in web artifacts (index.css)
 * so that multi-artifact projects share a cohesive visual identity.
 *
 * Replace the placeholder values below with values that match the project's
 * brand. If a sibling web artifact exists, read its index.css and convert the
 * HSL values to hex so both artifacts use the same palette.
 *
 * To add dark mode, add a `dark` key with the same token names.
 * The useColors() hook will automatically pick it up.
 */

const colors = {
  light: {
    // Legacy aliases (kept for backward compatibility)
    text: '#191B23',
    tint: '#4355B9',

    // Core surfaces
    background: '#F7F7FB',
    foreground: '#191B23',

    // Cards / elevated surfaces
    card: '#FFFFFF',
    cardForeground: '#191B23',

    // Primary action color (buttons, links, active states)
    primary: '#4355B9',
    primaryForeground: '#ffffff',

    // Secondary / less-emphasis interactive surfaces
    secondary: '#E8EAF7',
    secondaryForeground: '#20264C',

    // Muted / subdued elements (dividers, timestamps, placeholders)
    muted: '#EFF0F5',
    mutedForeground: '#646779',

    // Accent highlights (badges, selected items, focus rings)
    accent: '#E9EAF5',
    accentForeground: '#20264C',

    // Destructive actions (delete, error states)
    destructive: '#BA1A1A',
    destructiveForeground: '#ffffff',

    // Borders and input outlines
    border: '#DFE0E8',
    input: '#DFE0E8',
  },
  dark: {
    text: '#E4E2EC',
    tint: '#B9C3FF',
    background: '#111318',
    foreground: '#E4E2EC',
    card: '#1B1D24',
    cardForeground: '#E4E2EC',
    primary: '#B9C3FF',
    primaryForeground: '#202B66',
    secondary: '#292D3D',
    secondaryForeground: '#E0E3FF',
    muted: '#252730',
    mutedForeground: '#B8B9C6',
    accent: '#292D3D',
    accentForeground: '#E0E3FF',
    destructive: '#FFB4AB',
    destructiveForeground: '#690005',
    border: '#3A3C47',
    input: '#3A3C47',
  },

  // Border radius (in px). Sync from the sibling web artifact's --radius
  // CSS variable. This value applies to cards, buttons, inputs, and modals.
  radius: 20,
};

export default colors;
