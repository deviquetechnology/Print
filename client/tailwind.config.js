/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#EEF5FF', 100: '#D9E8FF', 200: '#BCD7FF', 300: '#8EBEFF', 400: '#599AFF',
          500: '#3375FF', 600: '#1B55F5', 700: '#1442E1', 800: '#1736B6', 900: '#19338F', 950: '#0B1E57',
        },
        ink: { DEFAULT: '#0F1B3D', soft: '#4A5677', mute: '#8A94AE' },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 1px 2px rgba(15,27,61,.04), 0 8px 24px -8px rgba(27,85,245,.12)',
        lift: '0 20px 50px -20px rgba(27,85,245,.35)',
      },
      borderRadius: { xl2: '1.25rem' },
    },
  },
  plugins: [],
};
