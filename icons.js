// Satır içi SVG simgeler (24x24, çizgi stili). Çevrimdışı çalışsın diye dışarıdan simge yüklenmez.
const CLOUD = 'M7.2 19a4.3 4.3 0 0 1-.7-8.54A5.8 5.8 0 0 1 17.6 9.5 4.8 4.8 0 0 1 17.2 19H7.2z';
const CLOUD_HIGH = 'M7 14.6a4.1 4.1 0 0 1-.6-8.15A5.5 5.5 0 0 1 17 5.5a4.4 4.4 0 0 1 .3 9.1H7z';

const PATHS = {
  sun:
    '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/>',
  moon: '<path d="M20.2 14.6A8.4 8.4 0 0 1 9.4 3.8a8.4 8.4 0 1 0 10.8 10.8z"/>',
  cloud: `<path d="${CLOUD}"/>`,
  'partly-day':
    '<circle cx="8" cy="8" r="2.7"/><path d="M8 2.3v1.2M2.3 8h1.2M3.9 3.9l.9.9M12.1 3.9l-.9.9"/><path d="M9.8 20.4a3.6 3.6 0 0 1-.5-7.2 4.8 4.8 0 0 1 9.1.9 3.4 3.4 0 0 1-.4 6.3H9.8z"/>',
  'partly-night':
    '<path d="M11.2 4.2A4.6 4.6 0 1 0 5.4 11a4.6 4.6 0 0 1 5.8-6.8z"/><path d="M9.8 20.4a3.6 3.6 0 0 1-.5-7.2 4.8 4.8 0 0 1 9.1.9 3.4 3.4 0 0 1-.4 6.3H9.8z"/>',
  fog: `<path d="M7 11a4 4 0 0 1 .5-7.9A5.2 5.2 0 0 1 17.7 4.7 4.2 4.2 0 0 1 17 11H7z"/><path d="M4 15h16M6.5 19h11"/>`,
  rain: `<path d="${CLOUD_HIGH}"/><path d="M8.6 17.6l-1 2.6M12.6 17.6l-1 2.6M16.6 17.6l-1 2.6"/>`,
  snow: `<path d="${CLOUD_HIGH}"/><path d="M8 18.2v.01M12 19.8v.01M16 18.2v.01M10 21.6v.01M14 21.6v.01" stroke-width="2.6"/>`,
  storm: `<path d="${CLOUD_HIGH}"/><path d="M12.9 15l-2.4 3.4h3l-1.8 3.1"/>`,
  drop: '<path d="M12 3.2c3.2 4 5.6 6.8 5.6 10a5.6 5.6 0 0 1-11.2 0c0-3.2 2.4-6 5.6-10z"/>',
  arrow: '<path d="M12 20V4M6.2 9.8L12 4l5.8 5.8"/>', // yukarı bakar; döndürülerek kullanılır
  spinner: '<circle cx="12" cy="12" r="9" stroke-opacity="0.3"/><path d="M12 3a9 9 0 0 1 9 9" stroke-linecap="round" stroke-opacity="1"/>',
  sliders:
    '<path d="M4 7h8M18 7h2M4 12h2M12 12h8M4 17h9M19 17h1"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="16" cy="17" r="2.2"/>',
  expand: '<path d="M5 9l7-5 7 5M5 15l7 5 7-5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
};

export function icon(name, size = 22, attrs = '') {
  return `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${attrs}>${PATHS[name] || PATHS.cloud}</svg>`;
}
