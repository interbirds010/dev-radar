import type { Config } from 'tailwindcss'

export default <Partial<Config>>{
  content: [
    './components/**/*.{js,vue,ts}',
    './layouts/**/*.vue',
    './pages/**/*.vue',
    './plugins/**/*.{js,ts}',
    './app.vue',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'Segoe UI', 'sans-serif'],
        mono: ['JetBrains Mono', 'Cascadia Code', 'monospace'],
      },
      colors: {
        ink: '#e8edf3',
        muted: '#8893a2',
        panel: '#11161d',
        line: '#252d38',
        accent: '#6ee7b7',
      },
      boxShadow: {
        panel: '0 24px 80px rgba(0, 0, 0, 0.28)',
      },
    },
  },
}
