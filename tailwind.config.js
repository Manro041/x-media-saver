/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        surface: {
          50: '#f8fafc',
          100: '#f1f5f9',
          200: '#e2e8f0',
          800: '#161b26',
          850: '#11151e',
          900: '#0b0e14',
          950: '#07090d',
        },
        accent: {
          DEFAULT: '#1d9bf0',
          hover: '#1a8cd8',
          soft: 'rgba(29, 155, 240, 0.14)',
        },
      },
      boxShadow: {
        glow: '0 0 0 1px rgba(29, 155, 240, 0.35), 0 8px 32px -8px rgba(29, 155, 240, 0.25)',
      },
    },
  },
  plugins: [],
};
