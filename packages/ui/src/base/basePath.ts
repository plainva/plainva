/**
 * Whether a path may hold a database config: only a `.base` file (review home-bookmark-chips-1, 2026-12-07). A list
 * that opened a picture, a PDF or a CSV as a database wrote its view settings as YAML over the file; a config is
 * never written into any other file, whatever screen asks. A module of its own, so a light caller (the settings) does
 * not load the config writer to ask.
 */
export function isBaseConfigPath(path: string): boolean {
  return /\.base$/i.test(path);
}
