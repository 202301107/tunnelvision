/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Palette: dark, high contrast. paper on ink is ~15:1; amber and teal are both > 8:1 on ink.
        ink: { DEFAULT: '#0E1622', 800: '#142031', 700: '#1B2A3F', 600: '#2A3B55' },
        paper: '#F3F1EA',
        amber: { DEFAULT: '#F2B33D' }, // warnings: a drop is near
        teal: { DEFAULT: '#3CC6B4' }, // predicted / safe
      },
      fontFamily: {
        display: ['"Space Grotesk Variable"', 'system-ui', 'sans-serif'],
        sans: ['"Inter Variable"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono Variable"', 'ui-monospace', 'monospace'],
      },
      minHeight: { touch: '3.5rem' },
    },
  },
  plugins: [],
};
