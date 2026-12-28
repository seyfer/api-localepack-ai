import { FormatType } from './format-type.enum';
import { OutputStructure } from './output-structure.enum';

export type PricingStrategy = 'chrome' | 'nextjs';
export type PromptStyle =
  | 'chrome'
  | 'store_listing'
  | 'nextjs'
  | 'i18next'
  | 'vue-i18n';

export interface FormatConfig {
  type: FormatType;

  /** Uses Chrome messages.json shape (top-level { message, description } objects) */
  usesMessageShape: boolean;

  /** Which pricing service to use */
  pricingStrategy: PricingStrategy;

  /** Default output structure when user doesn't pick one */
  defaultOutputStructure: OutputStructure;

  /** Key for the system prompt builder in OpenAIService */
  promptStyle: PromptStyle;

  /** Optional per-key character limits enforced after translation */
  charLimits?: Record<string, number>;

  /** Stripe checkout description label */
  checkoutLabel: string;

  /** Email copy describing the project type */
  emailProjectType: string;

  /** Content label used in the user prompt sent to the model */
  userPromptLabel: string;
}

const FORMAT_CONFIG_MAP: Record<FormatType, FormatConfig> = {
  [FormatType.CHROME]: {
    type: FormatType.CHROME,
    usesMessageShape: true,
    pricingStrategy: 'chrome',
    defaultOutputStructure: OutputStructure.LOCALE_FOLDERS,
    promptStyle: 'chrome',
    checkoutLabel: 'Chrome Extension',
    emailProjectType: 'Chrome extension locale files',
    userPromptLabel: 'Chrome extension messages.json',
  },

  [FormatType.STORE_LISTING]: {
    type: FormatType.STORE_LISTING,
    usesMessageShape: true,
    pricingStrategy: 'chrome',
    defaultOutputStructure: OutputStructure.LOCALE_FOLDERS,
    promptStyle: 'store_listing',
    charLimits: {
      appName: 75,
      shortDesc: 132,
      storeDesc: 16_000,
    },
    checkoutLabel: 'Chrome Web Store Listing',
    emailProjectType: 'Chrome Web Store listing translations',
    userPromptLabel: 'Chrome Web Store listing',
  },

  [FormatType.NEXT_INTL]: {
    type: FormatType.NEXT_INTL,
    usesMessageShape: false,
    pricingStrategy: 'nextjs',
    defaultOutputStructure: OutputStructure.SINGLE_FILE,
    promptStyle: 'nextjs',
    checkoutLabel: 'Next.js (next-intl)',
    emailProjectType: 'project locale files',
    userPromptLabel: 'Next.js application i18n',
  },

  [FormatType.REACT_I18NEXT]: {
    type: FormatType.REACT_I18NEXT,
    usesMessageShape: false,
    pricingStrategy: 'nextjs',
    defaultOutputStructure: OutputStructure.SINGLE_FILE,
    promptStyle: 'i18next',
    checkoutLabel: 'React (react-i18next)',
    emailProjectType: 'project locale files',
    userPromptLabel: 'React i18next application i18n',
  },

  [FormatType.I18NEXT]: {
    type: FormatType.I18NEXT,
    usesMessageShape: false,
    pricingStrategy: 'nextjs',
    defaultOutputStructure: OutputStructure.SINGLE_FILE,
    promptStyle: 'i18next',
    checkoutLabel: 'i18next',
    emailProjectType: 'i18next application locale files',
    userPromptLabel: 'i18next application i18n',
  },

  [FormatType.SIMPLE_JSON]: {
    type: FormatType.SIMPLE_JSON,
    usesMessageShape: false,
    pricingStrategy: 'nextjs',
    defaultOutputStructure: OutputStructure.SINGLE_FILE,
    promptStyle: 'nextjs',
    checkoutLabel: 'JSON (simple-json)',
    emailProjectType: 'project locale files',
    userPromptLabel: 'JSON i18n',
  },

  [FormatType.VUE_I18N]: {
    type: FormatType.VUE_I18N,
    usesMessageShape: false,
    pricingStrategy: 'nextjs',
    defaultOutputStructure: OutputStructure.SINGLE_FILE,
    promptStyle: 'vue-i18n',
    checkoutLabel: 'Vue i18n (Vue.js / Nuxt)',
    emailProjectType: 'Vue.js application locale files',
    userPromptLabel: 'Vue.js application i18n',
  },
};

/**
 * Resolve the format configuration for a given format type.
 * Falls back to CHROME config for unknown/null values.
 */
export function getFormatConfig(
  formatType: FormatType | string | null | undefined,
): FormatConfig {
  if (formatType && formatType in FORMAT_CONFIG_MAP) {
    return FORMAT_CONFIG_MAP[formatType as FormatType];
  }
  return FORMAT_CONFIG_MAP[FormatType.CHROME];
}
