// Default official SVG vector logos encoded as Data URLs
// Logo Sekolah: SMP Negeri 2 Situraja
// Logo Dinas: Dinas Pendidikan / Pemerintah Daerah

export const DEFAULT_SCHOOL_LOGO = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">
  <defs>
    <linearGradient id="blueGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1e3a8a"/>
      <stop offset="100%" stop-color="#2563eb"/>
    </linearGradient>
    <linearGradient id="goldGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#d97706"/>
    </linearGradient>
  </defs>
  <!-- Shield Outer -->
  <path d="M80 12 L138 32 C138 96 80 148 80 148 C80 148 22 96 22 32 Z" fill="url(#blueGrad)" stroke="#f59e0b" stroke-width="4" stroke-linejoin="round"/>
  <!-- Shield Inner Border -->
  <path d="M80 20 L130 38 C130 92 80 138 80 138 C80 138 30 92 30 38 Z" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.8"/>
  <!-- Golden Star on Top -->
  <polygon points="80,26 83,34 92,34 85,39 88,47 80,42 72,47 75,39 68,34 77,34" fill="#fbbf24"/>
  <!-- Open Book Symbol -->
  <path d="M80 72 C70 66 54 66 42 70 L42 98 C54 94 70 94 80 100 C90 94 106 94 118 98 L118 70 C106 66 90 66 80 72 Z" fill="#ffffff" stroke="#1e3a8a" stroke-width="2"/>
  <line x1="80" y1="72" x2="80" y2="100" stroke="#1e3a8a" stroke-width="2"/>
  <!-- Flaming Torch of Knowledge -->
  <path d="M78 52 C74 46 86 42 80 34 C88 42 84 48 82 52 Z" fill="#ef4444"/>
  <path d="M79 50 C76 46 83 44 80 40 C84 44 82 48 81 50 Z" fill="#fbbf24"/>
  <rect x="78" y="52" width="4" height="14" fill="#d97706" rx="1"/>
  <!-- Ribbon Banner Bottom -->
  <path d="M32 118 L80 112 L128 118 L122 130 L80 124 L38 130 Z" fill="url(#goldGrad)" stroke="#b45309" stroke-width="1.5"/>
  <text x="80" y="123" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.5" font-weight="900" fill="#1e1e24" letter-spacing="0.5">SMPN 2 SITURAJA</text>
  <!-- Motto / Small Text -->
  <text x="80" y="108" text-anchor="middle" font-family="Arial, sans-serif" font-size="6" font-weight="bold" fill="#ffffff" opacity="0.9">CERDAS • BERAKHLAK</text>
</svg>
`)}`;

export const DEFAULT_DINAS_LOGO = `data:image/svg+xml;utf8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">
  <defs>
    <linearGradient id="govGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#047857"/>
      <stop offset="100%" stop-color="#059669"/>
    </linearGradient>
    <linearGradient id="goldDinas" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#fbbf24"/>
      <stop offset="100%" stop-color="#d97706"/>
    </linearGradient>
  </defs>
  <!-- Outer Pentagon / Emblem -->
  <polygon points="80,10 148,58 122,142 38,142 12,58" fill="url(#govGrad)" stroke="#f59e0b" stroke-width="4"/>
  <polygon points="80,18 140,62 116,134 44,134 20,62" fill="none" stroke="#ffffff" stroke-width="2" opacity="0.85"/>
  <!-- Golden Wing Wings of Education (Tut Wuri Handayani motif) -->
  <path d="M80 50 C55 36 30 52 28 78 C40 76 56 68 80 82 C104 68 120 76 132 78 C130 52 105 36 80 50 Z" fill="url(#goldDinas)" stroke="#92400e" stroke-width="1.5"/>
  <!-- Flame Core (Red & White) -->
  <path d="M80 32 C74 44 86 48 80 62 C88 50 84 40 80 32 Z" fill="#dc2626"/>
  <circle cx="80" cy="54" r="3" fill="#ffffff"/>
  <!-- Open Book Base -->
  <path d="M80 84 C68 76 50 76 38 82 L38 108 C50 102 68 102 80 110 C92 102 110 102 122 108 L122 82 C110 76 92 76 80 84 Z" fill="#ffffff" stroke="#047857" stroke-width="2"/>
  <line x1="80" y1="84" x2="80" y2="110" stroke="#047857" stroke-width="2"/>
  <!-- Rice and Cotton Motifs -->
  <circle cx="50" cy="118" r="3" fill="#fbbf24"/>
  <circle cx="58" cy="122" r="3" fill="#fbbf24"/>
  <circle cx="66" cy="124" r="3" fill="#fbbf24"/>
  <circle cx="110" cy="118" r="3" fill="#ffffff"/>
  <circle cx="102" cy="122" r="3" fill="#ffffff"/>
  <circle cx="94" cy="124" r="3" fill="#ffffff"/>
  <!-- Ribbon Bottom -->
  <rect x="36" y="126" width="88" height="12" fill="#d97706" rx="3"/>
  <text x="80" y="135" text-anchor="middle" font-family="Arial, sans-serif" font-size="7" font-weight="900" fill="#ffffff" letter-spacing="0.5">DINAS PENDIDIKAN</text>
</svg>
`)}`;
