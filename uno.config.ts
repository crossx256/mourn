import { defineConfig, presetUno } from 'unocss';

export default defineConfig({
  presets: [presetUno()],
  theme: {
    // The utilities share the scale declared in src/css/system.scss.
    fontFamily: { mono: 'var(--font-mono)' },
    fontSize: {
      '2xs': ['var(--fs-xs)', '1.5'],
      xs: ['var(--fs-sm)', '1.55'],
      sm: ['var(--fs-md)', '1.55'],
      base: ['var(--fs-lg)', '1.6'],
      lg: ['var(--fs-xl)', '1.5'],
      xl: ['var(--fs-2xl)', '1.35'],
      '2xl': ['var(--fs-3xl)', '1.3'],
    },
    letterSpacing: {
      tighter: '0',
      tight: '0',
      wide: 'var(--ls-tight)',
      wider: 'var(--ls-label)',
      widest: 'var(--ls-wide)',
    },
    colors: {
      // Dashboard theme colors
      primary: 'rgb(var(--m-accent-rgb, 255 0 0))',
      'primary-dark': 'rgb(var(--m-legacyAccentDark-rgb, 65 1 1))',
      'primary-dim': 'rgb(var(--m-accent-rgb, 255 0 0) / 0.15)',
      accent: 'rgb(var(--m-accentAlt-rgb, 248 81 73))',
      'accent-secondary': 'rgb(var(--m-accentAlt2-rgb, 247 129 102))',
      // Backgrounds
      'dash-bg': 'rgb(var(--m-bg-rgb, 0 0 0))',
      'dash-sidebar': 'rgb(var(--m-elevated-rgb, 10 10 10))',
      'dash-panel': 'rgb(var(--m-surface-rgb, 13 13 13))',
      'dash-card': 'rgb(var(--m-card-rgb, 16 16 16))',
      // Borders
      'dash-border': 'rgb(var(--m-border-rgb, 38 38 38))',
      'dash-border-hover': 'rgb(var(--m-borderStrong-rgb, 58 58 58))',
      // Text
      'dash-text': 'rgb(var(--m-text-rgb, 238 238 238))',
      'dash-muted': 'rgb(var(--m-textMuted-rgb, 163 163 163))',
      'dash-dim': 'rgb(var(--m-textDim-rgb, 133 133 133))',
      // Status
      'dash-success': 'rgb(var(--m-success-rgb, 0 255 0))',
      'dash-warning': 'rgb(var(--m-warning-rgb, 255 170 0))',
      // Legacy aliases
      'bg-primary': 'rgb(var(--m-legacyBg-rgb, 13 17 23))',
      'text-primary': 'rgb(var(--m-accent-rgb, 255 0 0))',
      border: 'rgb(var(--m-legacyBorder-rgb, 48 54 61))',
      warning: 'rgb(var(--m-legacyWarning-rgb, 210 153 34))',
      danger: 'rgb(var(--m-danger-rgb, 248 81 73))',
      panel: 'rgb(var(--m-surface-rgb, 13 13 13))',
      card: 'rgb(var(--m-card-rgb, 16 16 16))',
      muted: 'rgb(var(--m-textMuted-rgb, 163 163 163))',
      hellamuted: 'rgb(var(--m-textDim-rgb, 133 133 133))',
      // Archive theme
      'arc-bg': 'rgb(var(--m-arcBg-rgb, 5 5 5))',
      'arc-surface': 'rgb(var(--m-arcSurface-rgb, 10 10 10))',
      'arc-card': 'rgb(var(--m-arcCard-rgb, 13 13 13))',
      'arc-border': 'rgb(255 255 255 / 0.1)',
      'arc-border-hover': 'rgb(255 255 255 / 0.18)',
      'arc-text': 'rgb(var(--m-arcText-rgb, 224 224 224))',
      'arc-muted': 'rgb(var(--m-arcMuted-rgb, 163 163 163))',
      'arc-dim': 'rgb(var(--m-arcDim-rgb, 133 133 133))',
      'arc-accent': 'rgb(var(--m-arcAccent-rgb, 192 192 192))',
      'arc-encrypted': 'rgb(var(--m-arcEncrypted-rgb, 255 51 51))',
    },
  },
  shortcuts: {
    'arc-page': 'min-h-screen bg-[#050505] text-[#E0E0E0] relative font-mono',
  },

});
