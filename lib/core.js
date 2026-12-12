(() => {
    'use strict';

    const ROOT_KEY = 'RTLFixancerCore';
    const CORE_VERSION = '4.2.4';
    if (globalThis[ROOT_KEY]?.version === CORE_VERSION) return;

    const DEFAULT_SETTINGS = Object.freeze({
        selectedFont: 'vazir',
        fontSize: 'default',
        detectionMode: 'balanced',
        uiLanguage: 'en',
        enabledSites: []
    });

    const VALID_FONTS = new Set(['vazir', 'shabnam', 'default']);
    const VALID_SIZES = new Set(['default', 'small', 'medium', 'large']);
    const VALID_MODES = new Set(['strict', 'balanced', 'relaxed']);
    const VALID_LANGUAGES = new Set(['en', 'fa']);

    // Cheap pre-filter: any character from a right-to-left script block.
    const RTL_HINT_RE = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
    const LETTER_RE = /\p{L}/u;
    const PERSIAN_CODES = new Set([0x067E, 0x0686, 0x0698, 0x06A9, 0x06AF, 0x06CC]);
    const MAX_CLASSIFY_LENGTH = 4000;

    function normalizeHostname(value) {
        if (typeof value !== 'string') return '';
        const candidate = value.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
        if (!candidate || /[\s/*@?#]/.test(candidate)) return '';
        try {
            const url = new URL(`http://${candidate}`);
            if (url.username || url.password || url.port || url.pathname !== '/') return '';
            return url.hostname.toLowerCase().replace(/^\.+|\.+$/g, '');
        } catch (_) {
            return '';
        }
    }

    function isSupportedUrl(value) {
        try {
            const url = value instanceof URL ? value : new URL(value);
            return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
        } catch (_) {
            return false;
        }
    }

    // Hostname of an http(s) URL, or '' for anything unsupported.
    function hostnameForUrl(value) {
        if (!isSupportedUrl(value)) return '';
        const url = value instanceof URL ? value : new URL(value);
        return normalizeHostname(url.hostname);
    }

    function matchPatternsForHost(hostname) {
        const host = normalizeHostname(hostname);
        if (!host) return [];
        return [`http://${host}/*`, `https://${host}/*`];
    }

    function siteMatches(enabledSites, hostname) {
        const host = normalizeHostname(hostname);
        if (!host || !Array.isArray(enabledSites)) return false;
        return enabledSites.some(site => normalizeHostname(site) === host);
    }

    function normalizeSites(value) {
        if (!Array.isArray(value)) return [];
        return [...new Set(value.map(normalizeHostname).filter(Boolean))].sort();
    }

    function normalizeSettings(value = {}) {
        const source = value && typeof value === 'object' ? value : {};
        return {
            selectedFont: VALID_FONTS.has(source.selectedFont) ? source.selectedFont : DEFAULT_SETTINGS.selectedFont,
            fontSize: VALID_SIZES.has(source.fontSize) ? source.fontSize : DEFAULT_SETTINGS.fontSize,
            detectionMode: VALID_MODES.has(source.detectionMode) ? source.detectionMode : DEFAULT_SETTINGS.detectionMode,
            uiLanguage: VALID_LANGUAGES.has(source.uiLanguage) ? source.uiLanguage : DEFAULT_SETTINGS.uiLanguage,
            enabledSites: normalizeSites(source.enabledSites)
        };
    }

    function registrationId(hostname) {
        const host = normalizeHostname(hostname);
        let hash = 14695981039346656037n;
        for (let index = 0; index < host.length; index += 1) {
            hash ^= BigInt(host.charCodeAt(index));
            hash = BigInt.asUintN(64, hash * 1099511628211n);
        }
        return `rtl-fixancer-${hash.toString(36)}`;
    }

    function getThreshold(mode) {
        switch (mode) {
            case 'strict':
                return { minRtl: 3, minRatio: 0.6 };
            case 'relaxed':
                return { minRtl: 1, minRatio: 0.2 };
            default:
                return { minRtl: 2, minRatio: 0.35 };
        }
    }

    function hasRtlCharacters(value) {
        return typeof value === 'string' && RTL_HINT_RE.test(value);
    }

    function classifyText(value, mode = DEFAULT_SETTINGS.detectionMode) {
        const text = typeof value === 'string' ? value.slice(0, MAX_CLASSIFY_LENGTH) : '';
        let rtlCount = 0;
        let ltrCount = 0;
        let persianCount = 0;
        let arabicCount = 0;
        let hebrewCount = 0;

        for (let index = 0; index < text.length; index += 1) {
            const code = text.charCodeAt(index);
            if ((code >= 0x0590 && code <= 0x05FF) || (code >= 0xFB1D && code <= 0xFB4F)) {
                rtlCount += 1;
                hebrewCount += 1;
            } else if ((code >= 0x0600 && code <= 0x08FF) || (code >= 0xFB50 && code <= 0xFDFF)
                || (code >= 0xFE70 && code <= 0xFEFF)) {
                rtlCount += 1;
                arabicCount += 1;
                if (PERSIAN_CODES.has(code) || (code >= 0x06F0 && code <= 0x06F9)) persianCount += 1;
            } else if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) {
                ltrCount += 1;
            } else if (code > 0x7F && LETTER_RE.test(text[index])) {
                // Any other letter (Latin-1, Cyrillic, Greek, CJK...) is left-to-right.
                ltrCount += 1;
            }
        }
        if (rtlCount === 0 && ltrCount === 0) {
            return { direction: 'neutral', language: null, rtlCount: 0, ltrCount: 0, ratio: 0 };
        }

        const strongCount = rtlCount + ltrCount;
        const ratio = strongCount > 0 ? rtlCount / strongCount : 0;
        const threshold = getThreshold(VALID_MODES.has(mode) ? mode : DEFAULT_SETTINGS.detectionMode);
        const direction = rtlCount >= threshold.minRtl && ratio >= threshold.minRatio ? 'rtl' : (ltrCount > 0 ? 'ltr' : 'neutral');

        let language = null;
        if (direction === 'rtl') {
            if (hebrewCount > arabicCount) language = 'he';
            else if (persianCount > 0) language = 'fa';
            else language = 'ar';
        }

        return { direction, language, rtlCount, ltrCount, ratio };
    }

    function fontStack(selectedFont, language) {
        const fallback = language === 'he'
            ? "'Noto Sans Hebrew', 'Segoe UI', Arial, sans-serif"
            : "'Noto Sans Arabic', 'Noto Naskh Arabic', Tahoma, Arial, sans-serif";
        if (selectedFont === 'vazir') return `'RTLFixancerVazir', ${fallback}`;
        if (selectedFont === 'shabnam') return `'RTLFixancerShabnam', ${fallback}`;
        return fallback;
    }

    globalThis[ROOT_KEY] = Object.freeze({
        version: CORE_VERSION,
        DEFAULT_SETTINGS,
        classifyText,
        fontStack,
        hasRtlCharacters,
        hostnameForUrl,
        isSupportedUrl,
        matchPatternsForHost,
        normalizeHostname,
        normalizeSettings,
        registrationId,
        siteMatches
    });
})();
