import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zhCN from "./locales/zh-CN";
import enUS from "./locales/en-US";
import jaJP from "./locales/ja-JP";

export const SUPPORTED_LANGUAGES = [
  { code: "zh-CN", label: "中文" },
  { code: "en-US", label: "EN" },
  { code: "ja-JP", label: "日本語" },
] as const;

export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]["code"];

const STORAGE_KEY = "ufv.language";

function normalizeLocale(tag: string | undefined): SupportedLanguageCode | null {
  if (!tag) return null;
  const lower = tag.toLowerCase();
  if (lower.startsWith("zh")) return "zh-CN";
  if (lower.startsWith("ja")) return "ja-JP";
  if (lower.startsWith("en")) return "en-US";
  return null;
}

function readSavedLanguage(): SupportedLanguageCode | null {
  try {
    const saved = window.localStorage?.getItem(STORAGE_KEY) ?? undefined;
    return normalizeLocale(saved);
  } catch {
    // Opaque-origin sandboxed iframes may disallow localStorage
    return null;
  }
}

export function detectSystemLanguage(): SupportedLanguageCode {
  const candidates: string[] = [];
  if (Array.isArray(navigator.languages)) {
    candidates.push(...navigator.languages);
  }
  if (navigator.language) {
    candidates.push(navigator.language);
  }
  for (const tag of candidates) {
    const matched = normalizeLocale(tag);
    if (matched) return matched;
  }
  return "en-US";
}

function resolveInitialLanguage(): SupportedLanguageCode {
  return readSavedLanguage() ?? detectSystemLanguage();
}

export function setUserLanguage(code: string): Promise<unknown> {
  const next = normalizeLocale(code) ?? "en-US";
  try {
    window.localStorage?.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore in opaque-origin sandbox
  }
  document.documentElement.lang = next;
  return i18n.changeLanguage(next);
}

const initialLng = resolveInitialLanguage();
document.documentElement.lang = initialLng;

void i18n.use(initReactI18next).init({
  resources: {
    "zh-CN": { translation: zhCN },
    "en-US": { translation: enUS },
    "ja-JP": { translation: jaJP },
  },
  lng: initialLng,
  fallbackLng: "en-US",
  interpolation: {
    escapeValue: false,
  },
});

if (typeof window !== "undefined") {
  window.addEventListener("languagechange", () => {
    if (!readSavedLanguage()) {
      const detected = detectSystemLanguage();
      document.documentElement.lang = detected;
      void i18n.changeLanguage(detected);
    }
  });
}

export default i18n;
