const THEME_STORAGE_KEY = 'cw_ui_theme';

export function createThemeController(toggleBtn, { onThemeChange } = {}) {
  let currentTheme = 'loft';
  try {
    if (localStorage.getItem(THEME_STORAGE_KEY) === 'lego') {
      currentTheme = 'lego';
    }
  } catch {
    // ignore storage errors
  }

  function applyTheme(theme, { persist = true, notify = true } = {}) {
    currentTheme = theme === 'lego' ? 'lego' : 'loft';
    document.documentElement.dataset.theme = currentTheme;
    if (toggleBtn) {
      const isLego = currentTheme === 'lego';
      toggleBtn.setAttribute('aria-pressed', String(isLego));
      toggleBtn.title = isLego ? 'Switch to Loft theme' : 'Switch to LEGO theme';
    }
    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, currentTheme);
      } catch {
        // ignore storage errors
      }
    }
    if (notify) {
      onThemeChange?.(currentTheme);
    }
  }

  applyTheme(currentTheme, { persist: false, notify: false });
  toggleBtn?.addEventListener('click', () => {
    applyTheme(currentTheme === 'lego' ? 'loft' : 'lego');
  });

  return {
    getTheme: () => currentTheme,
    applyTheme,
  };
}
