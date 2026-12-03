import type { Config } from 'tailwindcss'

const config: Config = {
  darkMode: ['variant', [
    '&:is(.dark *)',
    '@media (prefers-color-scheme: dark) { &:is(html:has([data-communication-base-theme]) *) }',
  ]],
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './src/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  prefix: '',
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: {
        '2xl': '1400px',
      },
    },
    extend: {
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Segoe UI', 'Roboto', 'Arial', 'sans-serif'],
      },
      colors: {
        // ===== shadcn/ui tokens (mantidos) =====
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },

        // ===== LP Factory 10 palette v1 (novos tokens; sem colisão) =====
        brand: {
          50: 'rgb(var(--brand-tint-rgb, 234 243 255) / <alpha-value>)',
          500: '#2F8CFF',
          600: '#1F78F2',
          700: '#1763D6',
          dark: {
            800: '#0F2B5C',
            900: '#0A1F42',
          },
        },
        ink: {
          900: '#1A1A1A',
          800: 'rgb(var(--ink-secondary-rgb, 42 42 42) / <alpha-value>)',
        },
        graytech: {
          600: '#5A5A5A',
          500: '#7A7A7A',
          300: '#DADADA',
          200: '#E6E6E6',
        },
        surface: {
          base: '#FFFFFF',
          app: 'rgb(var(--surface-app-rgb, 247 249 252) / <alpha-value>)',
          border: '#E9EEF5',
        },
        state: {
          success: 'rgb(var(--state-success-rgb, 21 128 61) / <alpha-value>)',
          error: 'rgb(var(--state-error-rgb, 185 28 28) / <alpha-value>)',
          warning: 'rgb(var(--state-warning-rgb, 217 119 6) / <alpha-value>)',
        },
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
      boxShadow: {
        card: '0 1px 2px rgba(16, 24, 40, 0.06), 0 1px 1px rgba(16, 24, 40, 0.04)',
      },
    },
  },
  plugins: [require('tailwindcss-animate')],
}

export default config
