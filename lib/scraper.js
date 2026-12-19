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
    meta: "info"
};
const BLOCKED_HOST = /(^|[.-])(nekopoi|pornhub|xvideos|xnxx|hentai|porn|bokep|nsfw|javhd|javbus|onlyfans)([.-]|$)/i;
const FILE_EXT = /\.(zip|rar|7z|tar|gz|apk|exe|msi|dmg|pdf|epub|mp3|m4a|wav|ogg|mp4|mkv|webm|mov|jpg|jpeg|png|webp|gif)(\?|#|$)/i;

function cleanText(value = "") {
    return String(value || "").replace(/\s+/g, " ").trim();
}

function parseInput(text = "") {
    const raw = String(text || "").trim();
    const urls = raw.match(/https?:\/\/[^\s<>\"',|]+/gi) || [];
    const trimUrl = (url) => url.replace(/[),.;]+$/, "");
    const url = urls[0] ? trimUrl(urls[0]) : "";
    const extraUrl = urls[1] ? trimUrl(urls[1]) : "";
    let rest = raw;
    for (const found of urls) rest = rest.replace(found, " ");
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

async function fetchPage(value) {
    const parsed = await assertSafeUrl(value);
    const response = await axios.get(parsed.href, {
        timeout: 15000,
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
            "Accept": "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
            "Accept-Language": "id-ID,id;q=0.9,en;q=0.7"
        }
    });
    const finalUrl = response.request?.res?.responseUrl || parsed.href;
    validateUrlSync(finalUrl);
    const contentType = String(response.headers?.["content-type"] || "");
    if (contentType && !/(text\/html|text\/plain|application\/xhtml|application\/json)/i.test(contentType)) {
        throw new Error(`Konten bukan halaman web (${contentType.split(";")[0]}).`);
    }
    return { url: finalUrl, html: String(response.data || ""), status: response.status };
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
    const page = await fetchPage(url);
    const $ = cheerio.load(page.html);
    return { ...pageInfo($, page.url), url: page.url, items: collectLinks($, page.url, 15) };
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
    return { ...pageInfo($, page.url), url: page.url, items };
}

function generateCode(baseUrl, actions) {
    const wanted = actions.filter((action) => ["home", "search", "download"].includes(action));
    const list = wanted.length ? wanted : ["home", "search", "download"];
    const lines = [
        "const axios = require(\"axios\");",
        "const cheerio = require(\"cheerio\");",
        "",
        `const BASE = ${JSON.stringify(baseUrl)};`,
        "",
        "async function getPage(url) {",
        "    const { data } = await axios.get(url, {",
        "        timeout: 15000,",
        "        headers: { \"User-Agent\": \"Mozilla/5.0\" }",
        "    });",
        "    return { url, $: cheerio.load(data) };",
        "}",
        "",
        "function clean(value = \"\") {",
        "    return String(value).replace(/\\s+/g, \" \").trim();",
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
            "    const { url, $ } = await getPage(BASE);",
            "    return { title: clean($(\"title\").first().text()), url, items: collect($, url) };",
            "}"
        );
    }
    if (list.includes("search")) {
        lines.push(
            "",
            "async function search(query) {",
            "    const target = new URL(BASE);",
            "    target.searchParams.set(\"s\", query);",
            "    const { url, $ } = await getPage(target.href);",
            "    return { query, url, items: collect($, url) };",
            "}"
        );
    }
    if (list.includes("download")) {
        lines.push(
            "",
            "async function download(pageUrl = BASE) {",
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
            "    return { url, items };",
            "}"
        );
    }
    lines.push(
        "",
        "async function main() {",
        "    const mode = process.argv[2] || \"home\";",
        "    const arg = process.argv.slice(3).join(\" \");"
    );
    if (list.includes("home")) lines.push("    if (mode === \"home\") return console.log(JSON.stringify(await home(), null, 2));");
    if (list.includes("search")) lines.push("    if (mode === \"search\") return console.log(JSON.stringify(await search(arg), null, 2));");
    if (list.includes("download")) lines.push("    if (mode === \"download\") return console.log(JSON.stringify(await download(arg || BASE), null, 2));");
    lines.push(
        `    console.log("Pakai: node scrape.js ${list.join("|")} [kata/link]");`,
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
    generateCode
};
