import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { APP_LANGUAGES, DEFAULT_LANGUAGE, matchAppLanguage } from './services/languages';
import { loadDateLocale } from './lib/dateLocale';
import { loadPart } from './lib/partLoad';

// Locale bundles load LAZILY (P2.8): all ten JSONs together are ~580 KB —
// roughly 40 % of the former initial bundle — while a session ever uses one
// language plus the English fallback. Adding a language still just means
// dropping the JSON into ./locales/ and registering it in APP_LANGUAGES; the
// locale parity test enforces that registry and files stay 1:1. Tests load
// every bundle eagerly via src/test-setup.ts instead.
const localeLoaders = import.meta.glob('./locales/*.json') as Record<
  string,
  () => Promise<{ default: Record<string, unknown> }>
>;

async function loadLanguage(code: string): Promise<void> {
  if (i18n.hasResourceBundle(code, 'translation')) return;
  const loader = localeLoaders[`./locales/${code}.json`];
  if (!loader) return;
  // Bounded (`loadPart`, review of B1b, round 3): a language that does not arrive ends its wait, and the app goes on
  // with what it has — the English fallback, or the keys — instead of a window that stays empty for ever.
  let mod: { default: Record<string, unknown> };
  try {
    mod = await loadPart(loader);
  } catch (error) {
    console.error(`[i18n] the ${code} locale could not be loaded`, error);
    return;
  }
  i18n.addResourceBundle(code, 'translation', mod.default, true, true);
}

const getOsLanguage = () =>
  matchAppLanguage(navigator.language || (navigator as { userLanguage?: string }).userLanguage);

const initialLanguage = getOsLanguage();

void i18n
  .use(initReactI18next)
  .init({
    resources: {},
    lng: initialLanguage,
    fallbackLng: DEFAULT_LANGUAGE,
    interpolation: {
      escapeValue: false // react already safes from xss
    }
  });

/**
 * The document's language follows the app's (plan Befunde 2026-10-06, S1).
 *
 * Both shells' index.html say `lang="en"`, and until now nothing ever changed
 * it: a German interface announced itself as English to a screen reader, and
 * to everything in the WebView that picks by language - the spell checker
 * where it reads the attribute, the Han glyph variants for Japanese against
 * Chinese. No stylesheet of the app selects on `:lang()` or hyphenates, so
 * the attribute changes nothing the app itself draws.
 */
function reflectDocumentLanguage(code: string | undefined): void {
  if (typeof document === "undefined" || !code) return;
  document.documentElement.lang = code;
}
i18n.on("languageChanged", reflectDocumentLanguage);
reflectDocumentLanguage(initialLanguage);

/**
 * Resolves once the initial language (plus the English fallback) is loaded.
 * main.tsx awaits this before the first render so no raw keys ever flash.
 */
export const i18nReady: Promise<void> = Promise.all([
  loadLanguage(initialLanguage),
  loadLanguage(DEFAULT_LANGUAGE),
  // Dates a person READS follow the app language too (`{{date:dddd}}` in a
  // template). The locale has to be resident before the first template runs,
  // because the engine resolves tokens synchronously.
  loadDateLocale(initialLanguage),
]).then(() => {
  // Re-announce the language so anything rendered early re-reads its strings.
  return i18n.changeLanguage(i18n.language).then(() => undefined);
});

/** Switches the app language, loading its bundle on demand first. */
export async function changeAppLanguage(code: string): Promise<void> {
  const resolved = APP_LANGUAGES.some((l) => l.code === code) ? code : matchAppLanguage(code);
  await Promise.all([loadLanguage(resolved), loadDateLocale(resolved)]);
  await i18n.changeLanguage(resolved);
}

/**
 * Test-only helper: loads every bundled locale eagerly. Vitest setups await
 * this so synchronous renders never show raw keys; the app itself only ever
 * loads the active language plus the English fallback.
 */
export async function loadAllLanguages(): Promise<void> {
  await Promise.all(
    Object.keys(localeLoaders).map((path) =>
      loadLanguage(path.replace("./locales/", "").replace(".json", "")),
    ),
  );
}

/**
 * Test-only seam, offered here beside `loadAllLanguages` so a test setup can pin
 * the date locale without the package barrel — importing that would load all of
 * @plainva/ui in front of every single test file (Befunde 2026-09-24, Z2).
 */
export { setDateLocaleForTests } from './lib/dateLocale';

export default i18n;
