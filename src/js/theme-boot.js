// Runs before first paint so the page never flashes the wrong theme.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('sifr.theme'); } catch (e) {}
  var theme = saved || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  document.documentElement.dataset.theme = theme;

  // Display settings for notes (see theme.js).
  try {
    var zoom = Number(localStorage.getItem('sifr.zoom'));
    if (zoom >= 50 && zoom <= 300) document.documentElement.style.setProperty('--doc-zoom', String(zoom / 100));
    if (localStorage.getItem('sifr.arabicFont') === 'plex') document.documentElement.dataset.arabicFont = 'plex';
  } catch (e) {}
})();
