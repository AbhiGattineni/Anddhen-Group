import { createTheme } from '@mui/material/styles';

const SANS =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const SERIF = "'Source Serif 4', 'Source Serif Pro', Georgia, 'Times New Roman', serif";

/**
 * Dashboards, tools and portals (/employeedashboard, /profile, /ati/…, /acs/…).
 * Unchanged from before the public redesign: MUI defaults with Inter.
 */
export const dashboardTheme = createTheme({
  typography: { fontFamily: SANS },
});

/**
 * Public site (home, about, contact, legal, auth, subsidiary pages): the
 * corporate parent-company look. Values mirror src/styles/brand.css.
 */
export const publicTheme = createTheme({
  palette: {
    primary: { main: '#16325C', dark: '#0F2340', light: '#1E4278', contrastText: '#FFFFFF' },
    secondary: { main: '#B8925A', dark: '#8A6A3A', light: '#D9BD8C', contrastText: '#0A1628' },
    text: { primary: '#0E1726', secondary: '#475467' },
    background: { default: '#F8F7F4', paper: '#FFFFFF' },
    divider: '#E4DFD5',
    success: { main: '#2F6B4F' },
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: SANS,
    h1: { fontFamily: SERIF, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.1 },
    h2: { fontFamily: SERIF, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.15 },
    h3: { fontFamily: SERIF, fontWeight: 600, letterSpacing: '-0.015em', lineHeight: 1.2 },
    h4: { fontFamily: SERIF, fontWeight: 600, letterSpacing: '-0.01em', lineHeight: 1.25 },
    h5: { fontFamily: SERIF, fontWeight: 600, lineHeight: 1.3 },
    h6: { fontFamily: SANS, fontWeight: 600, lineHeight: 1.4 },
    overline: {
      fontFamily: SANS,
      fontSize: '0.72rem',
      fontWeight: 700,
      letterSpacing: '0.16em',
      color: '#8A6A3A',
    },
    button: { textTransform: 'none', fontWeight: 600, letterSpacing: '0.01em' },
  },
  components: {
    MuiPaper: {
      styleOverrides: {
        root: { backgroundImage: 'none' },
        elevation: {
          border: '1px solid #E4DFD5',
          boxShadow: 'none',
        },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: {
          border: '1px solid #E4DFD5',
          boxShadow: 'none',
          borderRadius: 10,
          transition: 'border-color 0.25s ease, box-shadow 0.25s ease, transform 0.25s ease',
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 6, boxShadow: 'none', paddingInline: 20 },
        containedPrimary: { '&:hover': { backgroundColor: '#0F2340' } },
        outlinedPrimary: {
          borderColor: '#16325C',
          '&:hover': { backgroundColor: '#F1EEE7', borderColor: '#16325C' },
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 6,
          backgroundColor: '#FFFFFF',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: '#D3CCBF' },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#B8925A' },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: '#16325C' },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: 6, fontWeight: 600 },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: { border: '1px solid #E4DFD5' },
      },
    },
    MuiBackdrop: {
      styleOverrides: {
        root: { backgroundColor: 'rgba(7, 15, 29, 0.6)', backdropFilter: 'blur(3px)' },
        invisible: { backgroundColor: 'transparent', backdropFilter: 'none' },
      },
    },
  },
});

// Public pages: the marketing site, legal pages, auth, and each subsidiary's
// landing page. Everything else (dashboards, portals, tools) is an app route.
const PUBLIC_EXACT = new Set([
  '/',
  '/about',
  '/contact',
  '/login',
  '/register',
  '/resetpassword',
  '/not-authorized',
  '/t-and-c',
  '/privacypolicy',
  '/refundpolicy',
  '/returnpolicy',
  '/shippingpolicy',
  '/ams',
  '/acs',
  '/ass',
  '/aps',
  '/ati',
  '/ats',
  '/ans',
]);

export const isPublicPath = pathname => PUBLIC_EXACT.has(pathname.replace(/\/+$/, '') || '/');
