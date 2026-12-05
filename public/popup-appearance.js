// Local, synchronous first-paint mirror. The canonical setting stays in UserPreferences.
try {
  const appearance = localStorage.getItem('feedsculpt-popup-appearance');
  if (appearance === 'light' || appearance === 'dark') {
    document.documentElement.dataset.xaTheme = appearance;
    document.documentElement.style.colorScheme = appearance;
  }
} catch { /* System appearance works without local storage. */ }
