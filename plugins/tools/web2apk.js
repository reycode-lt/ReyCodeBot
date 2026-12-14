const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const REPO = "reycode-lt/build-apk";
const WORKFLOW = "web2apk.yml";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseInput(text) {
    const parts = String(text || "").split(/[,|;]/).map((part) => part.trim()).filter(Boolean);
    if (parts.length < 4) return null;
    const urls = parts.filter((part) => /^https?:\/\//i.test(part));
    const versionPart = parts.find((part) => /^v?\d+(\.\d+){1,2}$/i.test(part));
    const packageId = parts.find((part) => /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(part) && !/^https?:/i.test(part));
    const name = parts.find((part) => part !== versionPart && part !== packageId && !urls.includes(part));
    if (!name || !versionPart || !packageId || !urls.length) return null;
    let version = versionPart.replace(/^v/i, "");
    if (version.split(".").length === 2) version += ".0";
    return { name, version, packageId: packageId.toLowerCase(), url: urls[0], iconUrl: urls[1] || "" };
}

function validate(input) {
    if (!input.name || input.name.length > 40) return "Nama aplikasi kosong atau kepanjangan (maks 40 karakter).";
    if (!/^\d+\.\d+\.\d+$/.test(input.version)) return "Versi harus format x.y.z, contoh 1.0.0";
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(input.packageId)) return "Package ID tidak valid, contoh com.reycode.app";
    let parsed;
    try {
        parsed = new URL(input.url);
    } catch {
        return "URL tidak valid, contoh https://warungpanel.monikalabs.web.id";
    }
    if (!["http:", "https:"].includes(parsed.protocol)) return "URL harus http atau https.";
    if (input.iconUrl) {
        try {
            const icon = new URL(input.iconUrl);
            if (!["http:", "https:"].includes(icon.protocol)) return "URL icon harus http atau https.";
        } catch {
            return "URL icon tidak valid.";
        }
    }
    return null;
}

async function getIconBuffer(m) {
    const quoted = m.quoted;
    if (!quoted || typeof quoted.download !== "function") return null;
    const type = String(quoted.mtype || quoted.type || "").toLowerCase();
    if (type && !/image|sticker/.test(type)) return null;
    try {
        const buffer = await quoted.download();
        if (buffer && Buffer.isBuffer(buffer) && buffer.length > 0 && buffer.length <= 5 * 1024 * 1024) return buffer;
    } catch {}
    return null;
}

function github(token) {
    async function request(method, urlPath, body, raw) {
        const response = await fetch(`https://api.github.com${urlPath}`, {
            method,
            headers: {
                Authorization: `Bearer ${token}`,
                Accept: "application/vnd.github+json",
                "X-GitHub-Api-Version": "2022-11-28",
                "User-Agent": "ReyCodeBot",
                ...(body ? { "Content-Type": "application/json" } : {})
            },
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(60000)
        });
        if (!response.ok) {
            const error = new Error(`GitHub API ${response.status}`);
            error.status = response.status;
            throw error;
        }
        if (raw) return Buffer.from(await response.arrayBuffer());
        const text = await response.text();
        return text ? JSON.parse(text) : {};
    }
    return {
        get: (urlPath, raw) => request("GET", urlPath, null, raw),
        post: (urlPath, body) => request("POST", urlPath, body),
        put: (urlPath, body) => request("PUT", urlPath, body)
    };
}

async function uploadIcon(api, buffer) {
    const filePath = `icons/icon-${Date.now()}.png`;
    await api.put(`/repos/${REPO}/contents/${filePath}`, {
        message: "web2apk icon",
        content: buffer.toString("base64")
    });
    return `https://raw.githubusercontent.com/${REPO}/main/${filePath}`;
}

async function dispatch(api, input, iconUrl, withVersion) {
    const inputs = {
        web_url: input.url,
        app_name: input.name,
        package_id: input.packageId,
        icon_url: iconUrl || ""
    };
    if (withVersion) inputs.app_version = input.version;
    return api.post(`/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
        ref: "main",
        inputs
    });
}

async function waitRun(api, since) {
    let run = null;
    for (let attempt = 0; attempt < 30 && !run; attempt++) {
        await sleep(5000);
        const data = await api.get(`/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=5`);
        run = (data.workflow_runs || []).find((item) => new Date(item.created_at).getTime() >= since - 15000);
    }
    if (!run) throw new Error("Run build tidak ditemukan di GitHub Actions.");
    for (let attempt = 0; attempt < 120; attempt++) {
        const data = await api.get(`/repos/${REPO}/actions/runs/${run.id}`);
        if (data.status === "completed") {
            if (data.conclusion !== "success") throw new Error(`Build gagal di GitHub Actions (${data.conclusion}). Cek: ${data.html_url}`);
            return data;
        }
        await sleep(10000);
    }
    throw new Error(`Build kelamaan, cek manual: ${run.html_url}`);
}

function extractApk(zipBuffer) {
    let offset = 0;
    while (offset + 30 <= zipBuffer.length) {
        const signature = zipBuffer.readUInt32LE(offset);
        if (signature !== 0x04034b50) break;
        const method = zipBuffer.readUInt16LE(offset + 8);
        const compressedSize = zipBuffer.readUInt32LE(offset + 18);
        const nameLength = zipBuffer.readUInt16LE(offset + 26);
        const extraLength = zipBuffer.readUInt16LE(offset + 28);
        const name = zipBuffer.toString("utf8", offset + 30, offset + 30 + nameLength);
        const dataStart = offset + 30 + nameLength + extraLength;
        const compressed = zipBuffer.subarray(dataStart, dataStart + compressedSize);
        if (name.toLowerCase().endsWith(".apk")) {
            if (method === 0) return Buffer.from(compressed);
            if (method === 8) return zlib.inflateRawSync(compressed);
            throw new Error("Format zip artifact tidak didukung.");
        }
        offset = dataStart + compressedSize;
    }
    throw new Error("File APK tidak ditemukan di artifact.");
}

async function downloadApk(api, runId) {
    const data = await api.get(`/repos/${REPO}/actions/runs/${runId}/artifacts`);
    const artifact = (data.artifacts || [])[0];
    if (!artifact) throw new Error("Artifact APK tidak ditemukan.");
    const zip = await api.get(`/repos/${REPO}/actions/artifacts/${artifact.id}/zip`, true);
    return extractApk(zip);
}

function manualText(input, iconNote) {
    return [
        "📱 *Web2Apk*",
        "",
        "Bot belum bisa build otomatis karena token GitHub belum diisi di config.",
        "Jalanin manual di sini:",
        `https://github.com/${REPO}/actions/workflows/${WORKFLOW}`,
        "",
        "Klik Run workflow, isi:",
        `web_url: ${input.url}`,
        `app_name: ${input.name}`,
        `package_id: ${input.packageId}`,
        `app_version: ${input.version}`,
        `icon_url: ${input.iconUrl || "(kosong)"}`,
        iconNote || null,
        "",
        "Biar otomatis dari bot, owner isi di config.js:",
        "global.githubToken = \"token GitHub\"",
        "Token fine-grained, repo build-apk, izin Actions read/write + Contents read/write. Jangan kirim token lewat chat."
    ].filter((line) => line !== null).join("\n");
}

module.exports = {
    name: "Web2Apk",
    command: ["web2apk", "webtoapk"],
    category: "Tools",
    premiumOnly: true,

    async run(sock, m, { text, prefix }) {
        const p = prefix || "";
        const input = parseInput(text);
        if (!input) {
            return m.reply([
                "📱 *Web2Apk*",
                "",
                `Format: ${p}web2apk namaapk,versiapk,com.reycode.app,url`,
                `Contoh: ${p}web2apk WarungPanel,1.0.0,com.reycode.warungpanel,https://warungpanel.monikalabs.web.id`,
                "",
                "Reply foto buat icon, atau tambah ,url-icon di belakang."
            ].join("\n"));
        }
        const error = validate(input);
        if (error) return m.reply(`❌ ${error}`);

        const iconBuffer = await getIconBuffer(m);
        const token = global.githubToken || process.env.GITHUB_TOKEN || "";
        if (!token) {
            return m.reply(manualText(input, iconBuffer ? "Icon reply diterima, tapi upload icon butuh token GitHub." : ""));
        }

        await m.reply(`⏳ Build APK *${input.name}* v${input.version} dimulai di GitHub Actions, tunggu beberapa menit ya...`);
        try {
            const api = github(token);
            let iconUrl = input.iconUrl;
            if (iconBuffer) iconUrl = await uploadIcon(api, iconBuffer);
            const since = Date.now();
            try {
                await dispatch(api, input, iconUrl, true);
            } catch (dispatchError) {
                if (dispatchError.status !== 422) throw dispatchError;
                await dispatch(api, input, iconUrl, false);
            }
            const run = await waitRun(api, since);
            const apk = await downloadApk(api, run.id);
            const fileName = `${input.name.replace(/[^a-zA-Z0-9-_ ]/g, "").trim().replace(/\s+/g, "-") || "app"}-${input.version}.apk`;
            const tmpDir = path.join(__dirname, "../../tmp");
            fs.mkdirSync(tmpDir, { recursive: true });
            const tmpFile = path.join(tmpDir, fileName);
            fs.writeFileSync(tmpFile, apk);
            try {
                await m.sendDocument(apk, fileName, "application/vnd.android.package-archive", `✅ APK *${input.name}* v${input.version} jadi\nPackage: ${input.packageId}\nURL: ${input.url}`);
            } finally {
                try { fs.unlinkSync(tmpFile); } catch {}
            }
        } catch (buildError) {
            const status = buildError.status;
            const reason = status === 401 || status === 403
                ? "Token GitHub ditolak, cek izin Actions + Contents buat repo build-apk."
                : buildError.message;
            return m.reply(`❌ Build APK gagal: ${reason}`);
        }
    }
};

