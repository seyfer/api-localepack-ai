export enum OutputStructure {
  SINGLE_FILE = 'single-file', // {locale}.json at ZIP root — default for next-intl
  LOCALE_FOLDERS = 'locale-folders', // {locale}/messages.json — Chrome-compatible
  NAMESPACE_FILES = 'namespace-files', // {locale}/{namespace}.json — Phase B only
}
