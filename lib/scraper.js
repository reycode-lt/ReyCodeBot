const axios = require("axios");
const cheerio = require("cheerio");
const dns = require("dns").promises;
const net = require("net");

const ACTIONS = {
    home: "home",
    beranda: "home",
    search: "search",
    cari: "search",
    download: "download",
    unduh: "download",
    dl: "download",
    code: "code",
    kode: "code",
    source: "code",
    info: "info",
    meta: "info",
    api: "api",
    endpoint: "api",
    endpoints: "api"
};
const BLOCKED_HOST = /(^|[.-])(nekopoi|pornhub|xvideos|xnxx|hentai|porn|bokep|nsfw|javhd|javbus|onlyfans)([.-]|$)/i;
const FILE_EXT = /\.(zip|rar|7z|tar|gz|apk|exe|msi|dmg|pdf|epub|mp3|m4a|wav|ogg|mp4|mkv|webm|mov|jpg|jpeg|png|webp|gif)(\?|#|$)/i;

function cleanText(value = "") {
    return String(value || "").replace(/\s+/g, " ").trim();
}

function parseInput(text = "") {
    const raw = String(text || "").trim();
    const urls = raw.match(/https?:\/\/[^\s<>\"',|]+/gi) || [];
    if (!urls.length) {
        const bare = raw.match(/(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:\/[^\s<>"',|]*)?/i);
        if (bare) urls.push("https://" + bare[0]);
        if (bare) urls.bareDomain = bare[0];
    }
    const trimUrl = (url) => url.replace(/[),.;]+$/, "");
    const url = urls[0] ? trimUrl(urls[0]) : "";
    const extraUrl = urls[1] ? trimUrl(urls[1]) : "";
    let rest = raw;
    for (const found of urls) rest = rest.replace(found, " ");
    if (urls.bareDomain) rest = rest.replace(urls.bareDomain, " ");
    const tokens = rest.split(/[\s,|]+/).map((token) => token.trim()).filter(Boolean);
    const actions = [];
    const queryWords = [];
    for (const token of tokens) {
        const action = ACTIONS[token.toLowerCase()];
        if (action) {
            if (!actions.includes(action)) actions.push(action);
        } else {
            queryWords.push(token);
        }
    }
    if (!actions.length) actions.push("home");
    return { url, extraUrl, actions, query: queryWords.join(" ").trim() };
}

function isPrivateIp(ip) {
    if (net.isIPv4(ip)) {
        const parts = ip.split(".").map(Number);
        return parts[0] === 0 || parts[0] === 10 || parts[0] === 127 ||
            (parts[0] === 169 && parts[1] === 254) ||
            (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
            (parts[0] === 192 && parts[1] === 168) ||
            (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) ||
            parts[0] >= 224;
    }
    if (net.isIPv6(ip)) {
        const lower = ip.toLowerCase();
        return lower === "::1" || lower === "::" || lower.startsWith("fe80:") ||
            lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("::ffff:127.") ||
            lower.startsWith("::ffff:10.") || lower.startsWith("::ffff:192.168.");
    }
    return true;
}

function validateUrlSync(value) {
    let parsed;
    try {
        parsed = new URL(value);
    } catch {
        throw new Error("Link tidak valid. Contoh: scrape https://example.com,home,search,download");
    }
    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Link harus http:// atau https://");
    if (parsed.username || parsed.password) throw new Error("Link dengan username/password tidak didukung.");
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
        throw new Error("Host lokal/internal tidak boleh di-scrape.");
    }
    if (BLOCKED_HOST.test(host)) throw new Error("Situs dewasa tidak didukung fitur ini.");
    if (net.isIP(host) && isPrivateIp(host)) throw new Error("IP privat/lokal tidak boleh di-scrape.");
    return parsed;
}

async function assertSafeUrl(value) {
    const parsed = validateUrlSync(value);
    if (!net.isIP(parsed.hostname)) {
        const records = await dns.lookup(parsed.hostname, { all: true, verbatim: true });
        if (!records.length || records.some((record) => isPrivateIp(record.address))) {
            throw new Error("Host mengarah ke IP privat/lokal, scrape dibatalkan.");
        }
    }
    return parsed;
}

async function fetchPage(value, options = {}) {
    const parsed = await assertSafeUrl(value);
    let response;
    try {
        response = await axios.get(parsed.href, {
        timeout: options.timeout || 15000,
        maxRedirects: 5,
        maxContentLength: 3 * 1024 * 1024,
        maxBodyLength: 3 * 1024 * 1024,
        responseType: "text",
        transformResponse: [(data) => data],
        validateStatus: (status) => status >= 200 && status < 400,
        beforeRedirect: (options) => {
            const target = `${options.protocol}//${options.hostname}${options.path || "/"}`;
            validateUrlSync(target);
        },
        headers: {
            "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36 ReyCodeBot/2.0",
            "Accept": options.accept || "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
            "Accept-Language": "id-ID,id;q=0.9,en;q=0.7"
        }
        });
    } catch (error) {
        const status = error.response?.status;
        if (status) throw new Error(`HTTP ${status} dari situs tujuan.`);
        throw error;
    }
    const finalUrl = response.request?.res?.responseUrl || parsed.href;
    validateUrlSync(finalUrl);
    const contentType = String(response.headers?.["content-type"] || "");
    if (!options.anyContent && contentType && !/(text\/html|text\/plain|application\/xhtml|application\/json)/i.test(contentType)) {
        throw new Error(`Konten bukan halaman web (${contentType.split(";")[0]}).`);
    }
    return { url: finalUrl, html: String(response.data || ""), status: response.status, contentType };
}

function absoluteUrl(href, base) {
    try {
        const parsed = new URL(href, base);
        if (!["http:", "https:"].includes(parsed.protocol)) return "";
        parsed.hash = "";
        return parsed.href;
    } catch {
        return "";
    }
}

function pageInfo($, url) {
    const title = cleanText($("title").first().text()) || cleanText($("h1").first().text()) || new URL(url).hostname;
    const description = cleanText(
        $("meta[name='description']").attr("content") ||
        $("meta[property='og:description']").attr("content") || ""
    ).slice(0, 300);
    const image = absoluteUrl(
        $("meta[property='og:image']").attr("content") || $("meta[name='twitter:image']").attr("content") || "",
        url
    );
    return { title, description, image };
}

function collectLinks($, baseUrl, limit = 15) {
    const baseHost = new URL(baseUrl).hostname;
    const selectors = [
        ".mw-search-result-heading a[href], .search-result a[href], .result-title a[href], .post-title a[href], .entry-title a[href]",
        "article a[href]",
        "main h1 a[href], main h2 a[href], main h3 a[href]",
        "h1 a[href], h2 a[href], h3 a[href]",
        "main a[href]",
        "a[href]"
    ];
    const seen = new Set();
    const out = [];
    for (const selector of selectors) {
        $(selector).each((_, element) => {
            if (out.length >= limit) return false;
            const href = absoluteUrl($(element).attr("href"), baseUrl);
            const title = cleanText($(element).attr("title") || $(element).text());
            if (!href || seen.has(href) || href === baseUrl) return;
            if (title.length < 8 || title.length > 180) return;
            if (/^(home|beranda|login|register|daftar|masuk|menu|next|prev|previous|selanjutnya|sebelumnya)$/i.test(title)) return;
            let host = "";
            try { host = new URL(href).hostname; } catch { return; }
            if (host !== baseHost && out.length >= 5) return;
            seen.add(href);
            out.push({ title, url: href });
        });
        if (out.length >= Math.min(8, limit)) break;
    }
    return out;
}

function findSearchTarget($, baseUrl, query) {
    let found = null;
    $("form").each((_, form) => {
        if (found) return false;
        const method = String($(form).attr("method") || "get").toLowerCase();
        if (method !== "get") return;
        const inputs = $(form).find("input").toArray();
        const input = inputs.find((element) => {
            const type = String($(element).attr("type") || "text").toLowerCase();
            const name = String($(element).attr("name") || "");
            return ["search", "text", ""].includes(type) && /^(s|q|query|search|keyword|keywords|term)$/i.test(name);
        });
        if (!input) return;
        const action = absoluteUrl($(form).attr("action") || baseUrl, baseUrl) || baseUrl;
        const target = new URL(action);
        target.searchParams.set($(input).attr("name"), query || "contoh");
        found = target.href;
    });
    if (found) return found;
    const origin = new URL(baseUrl).origin;
    const target = new URL(origin + "/");
    target.searchParams.set("s", query || "contoh");
    return target.href;
}

async function scrapeHome(url) {
    try {
        const discovered = await discoverEndpoints(url);
        const endpoint = pickEndpoint(discovered.endpoints, "home");
        if (endpoint) {
            const result = await fetchJson(endpoint.url.replace("{query}", ""));
            const items = extractJsonItems(result.data, result.url, 15);
            if (items.length) return { title: discovered.title, description: discovered.description, url: discovered.url, items, source: "api", endpoint: endpoint.url, endpoints: discovered.endpoints };
        }
    } catch {}
    try {
        const page = await fetchPage(url);
        const $ = cheerio.load(page.html);
        return { ...pageInfo($, page.url), url: page.url, items: collectLinks($, page.url, 15), source: "html" };
    } catch (error) {
        if (/403|429/.test(String(error.message || error))) {
            return { title: new URL(url).hostname, description: "Homepage dilindungi anti-bot (403), endpoint API publik tetap diprobe langsung.", url, items: [], source: "blocked" };
        }
        throw error;
    }
}

async function scrapeInfo(url) {
    const page = await fetchPage(url);
    const $ = cheerio.load(page.html);
    const headings = [];
    $("h1, h2").each((_, element) => {
        const text = cleanText($(element).text());
        if (text && !headings.includes(text) && headings.length < 10) headings.push(text.slice(0, 160));
    });
    return { ...pageInfo($, page.url), url: page.url, headings, searchUrl: findSearchTarget($, page.url, "contoh") };
}

async function scrapeSearch(url, query) {
    if (query) {
        try {
            const discovered = await discoverEndpoints(url);
            const endpoint = pickEndpoint(discovered.endpoints, "search");
            if (endpoint) {
                let target = endpoint.url;
                if (target.includes("{query}")) {
                    target = target.replace("{query}", encodeURIComponent(query));
                } else {
                    const parsed = new URL(target);
                    const param = ["q", "query", "search", "keyword", "keywords", "s", "term"].find((key) => parsed.searchParams.has(key)) || "q";
                    parsed.searchParams.set(param, query);
                    target = parsed.href;
                }
                const result = await fetchJson(target);
                const items = extractJsonItems(result.data, result.url, 15);
                if (items.length) return { title: discovered.title, url: discovered.url, query, searchUrl: target, items, source: "api", endpoint: endpoint.url, endpoints: discovered.endpoints };
            }
        } catch {}
    }
    const home = await fetchPage(url);
    const $home = cheerio.load(home.html);
    const target = findSearchTarget($home, home.url, query);
    if (!query) {
        return { url: home.url, query: "", searchUrl: target, items: [], needsQuery: true };
    }
    const candidates = [target];
    const origin = new URL(home.url).origin;
    for (const path of ["/?q=", "/search?q=", "/?search=", "/search?query="]) {
        const candidate = origin + path + encodeURIComponent(query);
        if (!candidates.includes(candidate)) candidates.push(candidate);
    }
    let lastError = null;
    for (const candidate of candidates.slice(0, 4)) {
        try {
            const page = await fetchPage(candidate);
            const $ = cheerio.load(page.html);
            const items = collectLinks($, page.url, 15)
                .filter((item) => !/[?&](s|q|query|search|keyword)=/i.test(item.url));
            if (items.length) {
                return { ...pageInfo($, page.url), url: page.url, query, searchUrl: candidate, items };
            }
        } catch (error) {
            lastError = error;
        }
    }
    if (lastError && !candidates.length) throw lastError;
    return { url: home.url, query, searchUrl: target, items: [] };
}

async function scrapeDownload(url) {
    try {
        const discovered = await discoverEndpoints(url);
        const endpoint = pickEndpoint(discovered.endpoints, "download");
        if (endpoint && !endpoint.url.includes("{id}")) {
            const result = await fetchJson(endpoint.url.replace("{query}", ""));
            const items = extractJsonItems(result.data, result.url, 20);
            if (items.length) return { title: discovered.title, description: discovered.description, url: discovered.url, items, source: "api", endpoint: endpoint.url, endpoints: discovered.endpoints };
        }
    } catch {}
    const page = await fetchPage(url);
    const $ = cheerio.load(page.html);
    const seen = new Set();
    const items = [];
    const add = (title, href) => {
        const absolute = absoluteUrl(href, page.url);
        if (!absolute || seen.has(absolute) || items.length >= 20) return;
        seen.add(absolute);
        items.push({ title: cleanText(title).slice(0, 120) || "Download", url: absolute });
    };
    $("a[href]").each((_, element) => {
        const href = $(element).attr("href") || "";
        const text = cleanText($(element).text());
        if (FILE_EXT.test(href) || /\b(download|unduh|mirror|server\s*\d*|direct\s*link)\b/i.test(text) ||
            /\/(download|unduh|dl)(\/|\?|$)/i.test(href)) {
            add(text || "Download", href);
        }
    });
    $("video[src], audio[src], source[src]").each((_, element) => {
        add("Media", $(element).attr("src"));
    });
    return { ...pageInfo($, page.url), url: page.url, items, source: "html" };
}

const SECRET_PARAM = /^(token|access_token|api_?key|key|secret|password|passwd|auth|session|cookie|signature|sig)$/i;
const endpointCache = new Map();

function rootDomain(host) {
    const parts = String(host || "").toLowerCase().split(".").filter(Boolean);
    return parts.slice(-2).join(".");
}

function sameSite(url, base) {
    try {
        return rootDomain(new URL(url).hostname) === rootDomain(new URL(base).hostname);
    } catch {
        return false;
    }
}

function classifyEndpoint(url) {
    const text = decodeURIComponent(String(url)).toLowerCase();
    if (/search|query|keyword|cari/.test(text)) return "search";
    if (/download|unduh|detail|episode|watch|stream|file|mirror/.test(text)) return "download";
    if (/home|latest|popular|trending|feed|posts?|articles?|products?|list|new|recent|pokemon|users?|todos?|albums?|photos?/.test(text)) return "home";
    return "general";
}

function endpointScore(url, source) {
    const text = String(url).toLowerCase();
    let score = 0;
    if (/\/api(\/|\?|$)/.test(text)) score += 50;
    if (/\/(status|health)(\/|\?|$)/.test(text)) score += 55;
    if (/wp-json|graphql|openapi|swagger/.test(text)) score += 45;
    if (/\.json(\?|$)/.test(text)) score += 35;
    if (/ajax|rest|v\d+\//.test(text)) score += 20;
    if (/search|download|latest|popular|home|posts?|list/.test(text)) score += 15;
    if (source === "script") score += 10;
    if (source === "probe") score -= 40;
    if (/\/openapi\/operations\//.test(text)) score -= 45;
    if (/\/docs(\/|$)|fetch_api/.test(text)) score -= 30;
    if (/^https?:\/\/[^/]+\/(posts|users|todos|albums|photos|comments|products|articles)(\/|\?|$)/.test(text)) score += 40;
    if (/\{id\}/.test(text)) score -= 10;
    return score;
}

function normalizeCandidate(raw, base, source, out, method = "") {
    let value = String(raw || "").trim().replace(/\\u002f/gi, "/").replace(/\\\//g, "/");
    value = value.replace(/\$\{([^}]+)\}/g, (_, name) => /query|search|keyword|\bq\b/i.test(name) ? "{query}" : "{id}");
    if (!value || value.length > 500) return;
    if (/^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(value)) return;
    if (!/^(https?:\/\/|\/|\.\/|\.\.\/|api\/)/i.test(value)) return;
    const lower = value.toLowerCase();
    if (!/(\/api(\/|\?|$)|wp-json|graphql|openapi|swagger|\.json(\?|$)|ajax|\/rest(\/|\?|$)|search|download|\/status(\/|\?|$)|\/health(\/|\?|$))/.test(lower) &&
        !/^\/(posts|users|todos|albums|photos|comments|products|articles)(\/|\?|$)/.test(lower)) return;
    if (/\.(js|css|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|mp4|mp3)(\?|#|$)/i.test(lower)) return;
    if (/\/(login|logout|register|auth|oauth|token|admin|wp-admin)(\/|\?|$)/i.test(lower)) return;
    let parsed;
    try {
        parsed = new URL(value.replace("{query}", "__QUERY__").replace("{id}", "__ID__"), base);
    } catch {
        return;
    }
    if (!["http:", "https:"].includes(parsed.protocol)) return;
    if (parsed.username || parsed.password) return;
    if (!sameSite(parsed.href, base)) return;
    for (const key of parsed.searchParams.keys()) {
        if (SECRET_PARAM.test(key)) return;
    }
    parsed.hash = "";
    const url = parsed.href.replace("__QUERY__", "{query}").replace("__ID__", "{id}");
    try {
        validateUrlSync(url.replace("{query}", "test").replace("{id}", "1"));
    } catch {
        return;
    }
    const existing = out.get(url);
    const score = endpointScore(url, source);
    if (!existing || score > existing.score) {
        out.set(url, { url, method: method || (/graphql/i.test(url) ? "POST" : "GET"), kind: classifyEndpoint(url), source, score, valid: false, status: null, keys: [] });
    }
}

function extractCandidates(text, base, source, out) {
    const body = String(text || "").slice(0, 2000000);
    const quoted = body.match(/["'`]([^"'`\s<>]{2,500})["'`]/g) || [];
    for (const item of quoted) normalizeCandidate(item.slice(1, -1), base, source, out);
    const urls = body.match(/https?:\/\/[^\s"'`<>\\]+/gi) || [];
    for (const item of urls) normalizeCandidate(item, base, source, out);
    const paths = body.match(/\/(?:api|wp-json|graphql|rest|ajax)[A-Za-z0-9._~!$&'()*+,;=:@%/-]*(?:\?[A-Za-z0-9._~!$&'()*+,;=:@%/-]*)?/gi) || [];
    for (const item of paths) normalizeCandidate(item, base, source, out);
    const methodPatterns = [
        /axios\.(get|post|put|patch|delete)\s*\(\s*["'`]([^"'`]+)["'`]/gi,
        /\$\.(get|post|getJSON)\s*\(\s*["'`]([^"'`]+)["'`]/gi,
        /fetch\s*\(\s*["'`]([^"'`]+)["'`]\s*,\s*\{[^}]{0,300}?method\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`]/gi,
        /method\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`][^}]{0,300}?url\s*:\s*["'`]([^"'`]+)["'`]/gi,
        /url\s*:\s*["'`]([^"'`]+)["'`][^}]{0,300}?method\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`]/gi
    ];
    for (const regex of methodPatterns) {
        let match;
        while ((match = regex.exec(body)) !== null) {
            const firstIsMethod = /^(get|post|put|patch|delete|getjson)$/i.test(match[1]);
            const method = (firstIsMethod ? match[1] : match[2]).toUpperCase().replace("GETJSON", "GET");
            const candidate = firstIsMethod ? match[2] : match[1];
            normalizeCandidate(candidate, base, source + "-method", out, method);
        }
    }
    const baseUrls = [...body.matchAll(/baseURL\s*:\s*["'`]([^"'`]+)["'`]/gi)].map((match) => match[1]);
    for (const baseUrl of baseUrls) {
        const cleanBase = baseUrl.replace(/\/$/, "");
        for (const item of quoted) {
            const value = item.slice(1, -1);
            if (/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]+$/.test(value) && !/\.(js|css|png|jpe?g|webp|gif|svg|ico)$/i.test(value)) {
                normalizeCandidate(cleanBase + value, base, source + "-baseurl", out);
            }
        }
    }
    const concat = body.matchAll(/["'`](\/(?:api|wp-json|graphql|rest|ajax)[^"'`]*)["'`]\s*\+\s*[A-Za-z_$][\w$]*/gi);
    for (const match of concat) normalizeCandidate(match[1].replace(/\/?$/, "/{id}"), base, source + "-concat", out);
    const xhr = body.matchAll(/\.open\s*\(\s*["'`](GET|POST|PUT|PATCH|DELETE)["'`]\s*,\s*["'`]([^"'`]+)["'`]/gi);
    for (const match of xhr) normalizeCandidate(match[2], base, source + "-xhr", out, match[1].toUpperCase());
}

function extractEmbeddedData($, base) {
    const embedded = [];
    $("script[type='application/json'], script[type='application/ld+json'], script#__NEXT_DATA__, script#__NUXT_DATA__").each((_, element) => {
        const raw = $(element).html() || "";
        if (!raw.trim() || raw.length > 2000000) return;
        try {
            const data = JSON.parse(raw);
            embedded.push({
                id: $(element).attr("id") || $(element).attr("type") || "json",
                keys: jsonKeys(data),
                itemCount: extractJsonItems(data, base, 20).length,
                sampleItems: extractJsonItems(data, base, 5)
            });
        } catch {}
    });
    return embedded.slice(0, 6);
}

function jsonKeys(data) {
    if (Array.isArray(data)) {
        const first = data.find((item) => item && typeof item === "object");
        return first ? Object.keys(first).slice(0, 12) : ["array"];
    }
    if (data && typeof data === "object") return Object.keys(data).slice(0, 12);
    return [];
}

function extractJsonItems(data, base, limit = 15) {
    const items = [];
    const seen = new Set();
    const add = (title, url) => {
        const cleanTitle = cleanText(title).slice(0, 180);
        const absolute = url ? absoluteUrl(url, base) : "";
        const key = absolute || cleanTitle;
        if (!cleanTitle || cleanTitle.length < 2 || seen.has(key) || items.length >= limit) return;
        seen.add(key);
        items.push({ title: cleanTitle, url: absolute || base });
    };
    const visit = (value, depth) => {
        if (!value || depth > 5 || items.length >= limit) return;
        if (Array.isArray(value)) {
            for (const item of value) {
                if (item && typeof item === "object" && !Array.isArray(item)) {
                    const title = item.title || item.name || item.label || item.heading || item.slug || (item.id !== undefined ? `ID ${item.id}` : "");
                    let url = item.url || item.link || item.href || item.permalink || item.download || item.file || "";
                    if (!url && item.slug) url = "/" + String(item.slug).replace(/^\/+/, "");
                    if (title) add(title, url);
                }
                if (items.length >= limit) break;
            }
            if (!items.length) for (const item of value.slice(0, 10)) visit(item, depth + 1);
            return;
        }
        if (typeof value === "object") {
            const title = value.title || value.name || value.label;
            const url = value.url || value.link || value.href || value.download || value.file;
            if (title && url) add(title, url);
            for (const key of ["results", "data", "items", "posts", "articles", "products", "list", "entries", "records"]) {
                if (value[key]) visit(value[key], depth + 1);
            }
            if (!items.length) {
                for (const item of Object.values(value).slice(0, 20)) {
                    if (item && typeof item === "object") visit(item, depth + 1);
                    if (items.length >= limit) break;
                }
            }
        }
    };
    visit(data, 0);
    return items;
}

async function fetchJson(url, timeout) {
    const page = await fetchPage(url, { accept: "application/json,text/plain;q=0.8,*/*;q=0.5", anyContent: true, timeout });
    let data;
    try {
        data = JSON.parse(page.html);
    } catch {
        throw new Error("Endpoint tidak mengembalikan JSON publik.");
    }
    return { ...page, data };
}

async function discoverEndpoints(url) {
    const origin = new URL(url).origin;
    const cached = endpointCache.get(origin);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.value;
    let page;
    let homepageBlocked = false;
    try {
        page = await fetchPage(url);
    } catch (error) {
        if (!/403|429/.test(String(error.message || error))) throw error;
        homepageBlocked = true;
        page = { url, html: "", status: 403, contentType: "" };
    }
    const $ = cheerio.load(page.html);
    const candidates = new Map();
    extractCandidates(page.html, page.url, "html", candidates);
    $("a[href], link[href]").each((_, element) => {
        normalizeCandidate($(element).attr("href"), page.url, "link", candidates);
    });
    const embedded = extractEmbeddedData($, page.url);
    const scripts = [];
    $("script").each((_, element) => {
        const src = $(element).attr("src");
        const inline = $(element).html() || "";
        if (inline) extractCandidates(inline, page.url, "inline", candidates);
        if (src) {
            const absolute = absoluteUrl(src, page.url);
            if (absolute && sameSite(absolute, page.url) && !scripts.includes(absolute)) scripts.push(absolute);
        }
    });
    $("link[rel='preload'][as='script'], link[rel='modulepreload']").each((_, element) => {
        const absolute = absoluteUrl($(element).attr("href"), page.url);
        if (absolute && sameSite(absolute, page.url) && !scripts.includes(absolute)) scripts.push(absolute);
    });
    await Promise.all(scripts.slice(0, 12).map(async (script) => {
        try {
            const fetched = await fetchPage(script, { accept: "*/*", anyContent: true });
            extractCandidates(fetched.html, page.url, "script", candidates);
            const mapMatch = fetched.html.match(/sourceMappingURL=([^\s'"]+\.map)/);
            if (mapMatch) {
                try {
                    const mapUrl = absoluteUrl(mapMatch[1], script);
                    if (mapUrl && sameSite(mapUrl, page.url)) {
                        const mapFetched = await fetchPage(mapUrl, { accept: "*/*", anyContent: true });
                        const mapData = JSON.parse(mapFetched.html);
                        for (const sourceContent of (mapData.sourcesContent || []).slice(0, 20)) {
                            if (sourceContent) extractCandidates(sourceContent, page.url, "sourcemap", candidates);
                        }
                    }
                } catch {}
            }
        } catch {}
    }));
    const internalLinks = new Set();
    $("a[href]").each((_, element) => {
        const absolute = absoluteUrl($(element).attr("href"), page.url);
        if (absolute && sameSite(absolute, page.url) && absolute !== page.url && !FILE_EXT.test(absolute)) {
            internalLinks.add(absolute.split("#")[0]);
        }
    });
    await Promise.all([...internalLinks].slice(0, 8).map(async (link) => {
        try {
            const fetched = await fetchPage(link, { timeout: 8000 });
            extractCandidates(fetched.html, fetched.url, "crawl", candidates);
            const $crawl = cheerio.load(fetched.html);
            const crawlScripts = [];
            $crawl("script[src]").each((_, element) => {
                const absolute = absoluteUrl($crawl(element).attr("src"), fetched.url);
                if (absolute && sameSite(absolute, page.url) && crawlScripts.length < 4) crawlScripts.push(absolute);
            });
            await Promise.all(crawlScripts.map(async (script) => {
                try {
                    const jsFetched = await fetchPage(script, { accept: "*/*", anyContent: true, timeout: 8000 });
                    extractCandidates(jsFetched.html, fetched.url, "crawl-script", candidates);
                } catch {}
            }));
        } catch {}
    }));
    const wordlist = [
        "/status", "/health", "/wp-json/", "/api", "/api/", "/api/v1", "/api/v1/", "/api/v2", "/api/v2/",
        "/api/status", "/api/health", "/api/search", "/api/download", "/api/users", "/api/posts",
        "/api/products", "/api/articles", "/api/categories", "/api/tags", "/api/comments",
        "/api/latest", "/api/popular", "/api/trending", "/api/home", "/api/feed", "/api/list",
        "/graphql", "/openapi.json", "/api/openapi.json", "/swagger.json", "/api/docs.json", "/api/swagger.json"
    ];
    for (const path of wordlist) {
        normalizeCandidate(path, page.url, "wordlist", candidates);
    }
    const sorted = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, 32);
    const toValidate = sorted.filter((endpoint) => (endpoint.method === "GET" || /graphql/i.test(endpoint.url)) && !endpoint.url.includes("{id}")).slice(0, 20);
    let cursor = 0;
    const worker = async () => {
        while (cursor < toValidate.length) {
            const endpoint = toValidate[cursor++];
            const testUrl = endpoint.url.replace("{query}", encodeURIComponent("test"));
            try {
                let result;
                if (/graphql/i.test(testUrl)) {
                    const parsed = await assertSafeUrl(testUrl);
                    const response = await axios.post(parsed.href, { query: "{ __typename }" }, {
                        timeout: 7000,
                        maxRedirects: 5,
                        maxContentLength: 1024 * 1024,
                        validateStatus: (status) => status >= 200 && status < 400,
                        headers: { "Content-Type": "application/json", "Accept": "application/json" }
                    });
                    if (!response.data || typeof response.data !== "object") throw new Error("GraphQL tidak mengembalikan JSON publik.");
                    result = { url: testUrl, status: response.status, data: response.data };
                    endpoint.method = "POST";
                } else {
                    result = await fetchJson(testUrl, 7000);
                }
                endpoint.valid = true;
                endpoint.status = result.status;
                endpoint.keys = jsonKeys(result.data);
                endpoint.itemCount = extractJsonItems(result.data, result.url).length;
                endpoint.sampleItems = extractJsonItems(result.data, result.url, 5);
            } catch (error) {
                endpoint.error = String(error.message || error).slice(0, 120);
            }
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (sorted.some((endpoint) => endpoint.url.includes("wp-json"))) {
        for (const extra of [
            { url: new URL("/wp-json/wp/v2/posts?per_page=15", page.url).href, kind: "home" },
            { url: new URL("/wp-json/wp/v2/search?search={query}&per_page=15", page.url).href, kind: "search" }
        ]) {
            if (sorted.some((endpoint) => endpoint.url === extra.url)) continue;
            const endpoint = { ...extra, method: "GET", source: "wp-json", score: 60, valid: false, status: null, keys: [] };
            try {
                const result = await fetchJson(extra.url.replace("{query}", encodeURIComponent("test")), 7000);
                endpoint.valid = true;
                endpoint.status = result.status;
                endpoint.keys = jsonKeys(result.data);
                endpoint.itemCount = extractJsonItems(result.data, result.url).length;
            } catch (error) {
                endpoint.error = String(error.message || error).slice(0, 120);
            }
            sorted.push(endpoint);
        }
    }
    const openApiEndpoint = sorted.find((endpoint) => endpoint.valid && /openapi|swagger/i.test(endpoint.url));
    if (openApiEndpoint) {
        try {
            const spec = await fetchJson(openApiEndpoint.url, 7000);
            const paths = spec.data?.paths && typeof spec.data.paths === "object" ? spec.data.paths : {};
            const serverBase = Array.isArray(spec.data?.servers) && spec.data.servers[0]?.url
                ? absoluteUrl(spec.data.servers[0].url, page.url)
                : page.url;
            let added = 0;
            for (const [pathName, operations] of Object.entries(paths)) {
                if (added >= 12 || !operations || typeof operations !== "object") continue;
                for (const method of Object.keys(operations)) {
                    if (!["get", "post", "put", "patch", "delete"].includes(method.toLowerCase())) continue;
                    const cleanPath = pathName.replace(/\{[^}]+\}/g, "{id}");
                    const fullUrl = absoluteUrl(cleanPath, serverBase || page.url);
                    if (!fullUrl || sorted.some((endpoint) => endpoint.url === fullUrl && endpoint.method === method.toUpperCase())) continue;
                    const endpoint = {
                        url: fullUrl,
                        method: method.toUpperCase(),
                        kind: classifyEndpoint(fullUrl),
                        source: "openapi",
                        score: 65,
                        valid: false,
                        status: null,
                        keys: []
                    };
                    if (endpoint.method === "GET" && !endpoint.url.includes("{id}")) {
                        try {
                            const result = await fetchJson(endpoint.url.replace("{query}", encodeURIComponent("test")), 7000);
                            endpoint.valid = true;
                            endpoint.status = result.status;
                            endpoint.keys = jsonKeys(result.data);
                            endpoint.itemCount = extractJsonItems(result.data, result.url).length;
                        } catch (error) {
                            endpoint.error = String(error.message || error).slice(0, 120);
                        }
                    }
                    sorted.push(endpoint);
                    added++;
                    if (added >= 12) break;
                }
            }
        } catch {}
    }
    sorted.sort((a, b) => (b.valid - a.valid) || (b.score - a.score));
    const info = pageInfo($, page.url);
    const value = { ...info, url: page.url, endpoints: sorted, embedded, homepageBlocked };
    endpointCache.set(origin, { at: Date.now(), value });
    return value;
}

function pickEndpoint(endpoints, kind) {
    const valid = endpoints.filter((endpoint) => endpoint.valid && endpoint.method === "GET");
    return valid.find((endpoint) => endpoint.kind === kind && (endpoint.itemCount || kind !== "home")) ||
        valid.find((endpoint) => endpoint.kind === kind) ||
        (kind === "home" ? valid.find((endpoint) => endpoint.itemCount) : null) ||
        null;
}

async function scrapeApi(url) {
    return discoverEndpoints(url);
}


function generateCode(baseUrl, actions, endpoints = []) {
    const wanted = actions.filter((action) => ["home", "search", "download"].includes(action));
    const list = wanted.length ? wanted : ["home", "search", "download"];
    const picked = {
        home: pickEndpoint(endpoints, "home")?.url || "",
        search: pickEndpoint(endpoints, "search")?.url || "",
        download: pickEndpoint(endpoints, "download")?.url || "",
        all: endpoints.filter((endpoint) => endpoint.valid).map((endpoint) => endpoint.url)
    };
    const lines = [
        "const axios = require(\"axios\");",
        "const cheerio = require(\"cheerio\");",
        "",
        `const BASE = ${JSON.stringify(baseUrl)};`,
        `const ENDPOINTS = ${JSON.stringify(picked, null, 4)};`,
        "",
        "const headers = { \"User-Agent\": \"Mozilla/5.0\", \"Accept\": \"application/json,text/html;q=0.9,*/*;q=0.5\" };",
        "",
        "async function getJson(url) {",
        "    const { data } = await axios.get(url, { timeout: 15000, headers });",
        "    return typeof data === \"string\" ? JSON.parse(data) : data;",
        "}",
        "",
        "async function getPage(url) {",
        "    const { data } = await axios.get(url, { timeout: 15000, headers });",
        "    return { url, $: cheerio.load(data) };",
        "}",
        "",
        "function clean(value = \"\") {",
        "    return String(value).replace(/\\s+/g, \" \").trim();",
        "}",
        "",
        "function jsonItems(data, base) {",
        "    const items = [];",
        "    const seen = new Set();",
        "    const visit = (value, depth) => {",
        "        if (!value || depth > 5 || items.length >= 20) return;",
        "        if (Array.isArray(value)) {",
        "            for (const item of value) {",
        "                if (item && typeof item === \"object\") {",
        "                    const title = clean(item.title || item.name || item.label || item.slug || (item.id !== undefined ? \"ID \" + item.id : \"\"));",
        "                    let url = item.url || item.link || item.href || item.permalink || item.download || item.file || \"\";",
        "                    if (!url && item.slug) url = \"/\" + String(item.slug).replace(/^\\/+/, \"\");",
        "                    try { url = url ? new URL(url, base).href : base; } catch { url = base; }",
        "                    if (title && !seen.has(url + title)) { seen.add(url + title); items.push({ title, url }); }",
        "                }",
        "                if (items.length >= 20) break;",
        "            }",
        "            return;",
        "        }",
        "        if (typeof value === \"object\") {",
        "            for (const key of [\"results\", \"data\", \"items\", \"posts\", \"articles\", \"products\", \"list\", \"entries\", \"records\"]) {",
        "                if (value[key]) visit(value[key], depth + 1);",
        "            }",
        "            if (!items.length) for (const item of Object.values(value).slice(0, 20)) if (item && typeof item === \"object\") visit(item, depth + 1);",
        "        }",
        "    };",
        "    visit(data, 0);",
        "    return items;",
        "}",
        "",
        "function collect($, base) {",
        "    const seen = new Set();",
        "    const items = [];",
        "    $(\"article a[href], main a[href], h2 a[href], h3 a[href], a[href]\").each((_, element) => {",
        "        const title = clean($(element).text());",
        "        let url = \"\";",
        "        try { url = new URL($(element).attr(\"href\"), base).href; } catch { return; }",
        "        if (title.length < 8 || seen.has(url) || items.length >= 20) return;",
        "        seen.add(url);",
        "        items.push({ title, url });",
        "    });",
        "    return items;",
        "}"
    ];
    if (list.includes("home")) {
        lines.push(
            "",
            "async function home() {",
            "    if (ENDPOINTS.home) {",
            "        const data = await getJson(ENDPOINTS.home);",
            "        const items = jsonItems(data, BASE);",
            "        if (items.length) return { source: \"api\", endpoint: ENDPOINTS.home, url: BASE, items };",
            "    }",
            "    const { url, $ } = await getPage(BASE);",
            "    return { source: \"html\", title: clean($(\"title\").first().text()), url, items: collect($, url) };",
            "}"
        );
    }
    if (list.includes("search")) {
        lines.push(
            "",
            "async function search(query) {",
            "    if (ENDPOINTS.search) {",
            "        let target = ENDPOINTS.search;",
            "        if (target.includes(\"{query}\")) {",
            "            target = target.replace(\"{query}\", encodeURIComponent(query));",
            "        } else {",
            "            const parsed = new URL(target);",
            "            const param = [\"q\", \"query\", \"search\", \"keyword\", \"keywords\", \"s\", \"term\"].find((key) => parsed.searchParams.has(key)) || \"q\";",
            "            parsed.searchParams.set(param, query);",
            "            target = parsed.href;",
            "        }",
            "        const data = await getJson(target);",
            "        const items = jsonItems(data, BASE);",
            "        if (items.length) return { source: \"api\", endpoint: ENDPOINTS.search, query, url: target, items };",
            "    }",
            "    const target = new URL(BASE);",
            "    target.searchParams.set(\"s\", query);",
            "    const { url, $ } = await getPage(target.href);",
            "    return { source: \"html\", query, url, items: collect($, url) };",
            "}"
        );
    }
    if (list.includes("download")) {
        lines.push(
            "",
            "async function download(pageUrl = BASE) {",
            "    if (ENDPOINTS.download && pageUrl === BASE) {",
            "        const data = await getJson(ENDPOINTS.download);",
            "        const items = jsonItems(data, BASE);",
            "        if (items.length) return { source: \"api\", endpoint: ENDPOINTS.download, url: BASE, items };",
            "    }",
            "    const { url, $ } = await getPage(pageUrl);",
            "    const seen = new Set();",
            "    const items = [];",
            "    $(\"a[href]\").each((_, element) => {",
            "        const href = $(element).attr(\"href\") || \"\";",
            "        const title = clean($(element).text());",
            "        if (!/\\.(zip|rar|7z|apk|pdf|mp3|mp4|mkv)(\\?|#|$)/i.test(href) && !/download|unduh/i.test(title)) return;",
            "        let absolute = \"\";",
            "        try { absolute = new URL(href, url).href; } catch { return; }",
            "        if (seen.has(absolute)) return;",
            "        seen.add(absolute);",
            "        items.push({ title: title || \"Download\", url: absolute });",
            "    });",
            "    return { source: \"html\", url, items };",
            "}"
        );
    }
    lines.push(
        "",
        "async function main() {",
        "    const mode = process.argv[2] || \"home\";",
        "    const arg = process.argv.slice(3).join(\" \");",
        "    if (mode === \"api\") return console.log(JSON.stringify(ENDPOINTS, null, 2));"
    );
    if (list.includes("home")) lines.push("    if (mode === \"home\") return console.log(JSON.stringify(await home(), null, 2));");
    if (list.includes("search")) lines.push("    if (mode === \"search\") return console.log(JSON.stringify(await search(arg), null, 2));");
    if (list.includes("download")) lines.push("    if (mode === \"download\") return console.log(JSON.stringify(await download(arg || BASE), null, 2));");
    lines.push(
        `    console.log("Pakai: node scrape.js api|${list.join("|")} [kata/link]");`,
        "}",
        "",
        "main().catch((error) => {",
        "    console.error(error.message);",
        "    process.exit(1);",
        "});",
        ""
    );
    return lines.join("\n");
}

module.exports = {
    parseInput,
    assertSafeUrl,
    scrapeHome,
    scrapeInfo,
    scrapeSearch,
    scrapeDownload,
    scrapeApi,
    discoverEndpoints,
    generateCode
};
