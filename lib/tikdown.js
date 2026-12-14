const https = require("https");

function postForm(url, formObj) {
    return new Promise((resolve, reject) => {
        const body = new URLSearchParams(formObj).toString();
        const parsed = new URL(url);

        const req = https.request(
            {
                hostname: parsed.hostname,
                path: parsed.pathname + parsed.search,
                method: "POST",
                timeout: 30000,
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                    "Content-Length": Buffer.byteLength(body),
                    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                    Accept: "application/json, text/javascript, */*; q=0.01",
                    Origin: "https://www.tikwm.com",
                    Referer: "https://www.tikwm.com/"
                }
            },
            (res) => {
                let raw = "";
                res.on("data", (chunk) => {
                    raw += chunk;
                });
                res.on("end", () => {
                    try {
                        resolve(JSON.parse(raw));
                    } catch {
                        reject(new Error("Gagal mem-parsing respons scraper TikTok."));
                    }
                });
            }
        );

        req.on("timeout", () => req.destroy(new Error("Koneksi ke server TikTok timeout.")));
        req.on("error", reject);
        req.write(body);
        req.end();
    });
}

function fixUrl(pathOrUrl) {
    if (!pathOrUrl) return "";
    if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
    return `https://www.tikwm.com${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;
}

async function tikdown(tiktokUrl) {
    const json = await postForm("https://www.tikwm.com/api/", {
        url: tiktokUrl,
        count: 12,
        cursor: 0,
        web: 1,
        hd: 1
    });

    if (json?.code !== 0 || !json?.data) {
        throw new Error(json?.msg || "Video atau foto TikTok tidak ditemukan / akun privat.");
    }

    const d = json.data;
    const images = Array.isArray(d.images) ? d.images.map(fixUrl).filter(Boolean) : [];
    const isImage = images.length > 0;

    return {
        type: isImage ? "image" : "video",
        title: d.title || "-",
        author: d.author?.nickname || d.author?.unique_id || "-",
        username: d.author?.unique_id || "-",
        duration: d.duration || 0,
        videoUrl: isImage ? "" : fixUrl(d.hdplay || d.play || d.wmplay),
        video: {
            fhd: fixUrl(d.hdplay),
            hd: fixUrl(d.play),
            sd: fixUrl(d.wmplay)
        },
        images,
        audio: fixUrl(d.music || d.music_info?.play)
    };
}

async function searchTikTok(query) {
    const json = await postForm("https://www.tikwm.com/api/feed/search", {
        keywords: query,
        count: 5,
        cursor: 0,
        web: 1,
        hd: 1
    });

    const videos = json?.data?.videos;
    if (json?.code !== 0 || !Array.isArray(videos) || !videos.length) {
        return null;
    }

    const d = videos[0];
    return {
        type: "video",
        title: d.title || "-",
        author: d.author?.nickname || d.author?.unique_id || "-",
        username: d.author?.unique_id || "-",
        duration: d.duration || 0,
        videoUrl: fixUrl(d.hdplay || d.play || d.wmplay),
        images: [],
        audio: fixUrl(d.music || d.music_info?.play)
    };
}

module.exports = {
    tikdown,
    searchTikTok
};

