const common = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 1.8,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': true,
} as const;

export const MetronomeIcon = () => (
  <svg {...common}><path d="M9 3h6l4 18H5L9 3z" /><path d="M12 15l5-9" /><path d="M7.5 15h9" /></svg>
);

export const TunerIcon = () => (
  <svg {...common}><path d="M4 17a8 8 0 0 1 16 0" /><path d="M12 17l3-6" /><circle cx="12" cy="17" r="1.2" /></svg>
);

export const ToneIcon = () => (
  <svg {...common}><path d="M2 12c2.5-6 5-6 7.5 0s5 6 7.5 0 3.5-4 5-2" /></svg>
);

export const AnalyzerIcon = () => (
  <svg {...common}><path d="M4 20V14M8 20V8M12 20V11M16 20V5M20 20V13" /></svg>
);
