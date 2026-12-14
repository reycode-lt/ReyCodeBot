
const fs = require("fs");

const {
    getJamPercentage,
    createProgressBar,
    checkNumberRegistered,
    checkMetaBusiness,
    getBioInfo,
    createBioResultFile,
    parseNumbersFromBuffer
} = require("../../lib/cekbio");

// ==========================================
// GLOBAL QUEUE
// ==========================================

if (!global.cekbioQueueState) {
    global.cekbioQueueState = {
        list: [],
        processing: false,
        activeJob: null
    };
}

const queueState = global.cekbioQueueState;

const FREE_USER_LIMIT = 100;
const CONCURRENCY = 5;

// ==========================================
// STATUS HELPERS
// ==========================================

function getRegistrationStatus(result) {
    if (result?.status) {
        return result.status;
    }

    // Kompatibilitas dengan lib/cekbio.js versi lama
    if (result?.exists === true) return "registered";
    if (result?.exists === false && !result?.error) {
        return "unregistered";
    }

    return "unknown";
}

function normalizeStatusData(result) {
    let raw = result;

    if (Array.isArray(raw)) {
        raw = raw[0]?.status || raw[0];
    }

    if (raw && typeof raw === "object") {
        const bio =
            raw.status !== undefined
                ? raw.status
                : raw.text !== undefined
                    ? raw.text
                    : "";

        return {
            bio: typeof bio === "string" ? bio : String(bio || ""),
            setAt: raw.setAt
                ? new Date(raw.setAt)
                : null
        };
    }

    if (typeof raw === "string") {
        return {
            bio: raw,
            setAt: null
        };
    }

    return {
        bio: "",
        setAt: null
    };
}

function getResultCounts(results) {
    const list = results.filter(Boolean);

    const registered = list.filter(
        r => r.registrationStatus === "registered"
    );

    return {
        registered: registered.length,

        business: registered.filter(
            r => r.metaBusiness
        ).length,

        personal: registered.filter(
            r => r.accountType === "personal"
        ).length,

        unknownType: registered.filter(
            r => r.accountType === "unknown"
        ).length,

        unregistered: list.filter(
            r => r.registrationStatus === "unregistered"
        ).length,

        failed: list.filter(
            r => r.registrationStatus === "unknown"
        ).length,

        withBio: list.filter(
            r => r.registrationStatus === "registered" &&
                Boolean(r.bio)
        ).length
    };
}

// ==========================================
// BIO CHECK
// ==========================================

async function checkBioData(sock, jid) {
    let bio = "";
    let setAt = null;

    try {
        if (typeof sock.fetchStatus === "function") {
            const response = await sock.fetchStatus(jid);
            const parsed = normalizeStatusData(response);

            bio = parsed.bio;
            setAt = parsed.setAt;
        }
    } catch {
        // Lanjutkan dengan fallback store
    }

    // Fallback jika fetchStatus tidak memberikan data
    if (!bio && typeof getBioInfo === "function") {
        try {
            const stored = getBioInfo(sock, jid);

            if (stored) {
                bio = stored.bio || "";
                setAt = stored.setAt
                    ? new Date(stored.setAt)
                    : setAt;
            }
        } catch {}
    }

    if (
        setAt &&
        Number.isNaN(new Date(setAt).getTime())
    ) {
        setAt = null;
    }

    return {
        bio,
        setAt
    };
}

// ==========================================
// PROCESS JOB
// ==========================================

async function processBioJob(job) {
    const {
        sock,
        m,
        validNumbers,
        sourceLabel,
        statusMsg
    } = job;

    const total = validNumbers.length;

    const results = new Array(total);

    let processedCount = 0;
    let lastEditedAt = 0;
    let lastEditedCount = 0;

    const stepSize =
        total <= 10
            ? 2
            : total <= 30
                ? 3
                : Math.max(5, Math.ceil(total / 10));

    // ======================================
    // PROGRESS MESSAGE
    // ======================================

    const updateProgressMessage = async (
        currentNum,
        force = false
    ) => {
        const now = Date.now();

        const isDone = processedCount >= total;

        const reachedStep =
            processedCount - lastEditedCount >= stepSize;

        if (
            !force &&
            !isDone &&
            (!reachedStep || now - lastEditedAt < 900)
        ) {
            return;
        }

        lastEditedAt = now;
        lastEditedCount = processedCount;

        const counts = getResultCounts(results);

        const progressBar = createProgressBar(
            processedCount,
            total
        );

        const text =
            `⏳ *PROSES CEK BIO WHATSAPP*\n` +
            `${progressBar} (*${processedCount}/${total}*)\n\n` +
            `📱 *Nomor*              : ${currentNum || "-"}\n` +
            `✅ *Terdaftar*          : ${counts.registered}\n` +
            `🏢 *WA Business*        : ${counts.business}\n` +
            `👤 *WA Personal*        : ${counts.personal}\n` +
            `❔ *Tipe Tidak Diketahui*: ${counts.unknownType}\n` +
            `❌ *Tidak Terdaftar*    : ${counts.unregistered}\n` +
            `⚠️ *Gagal Diperiksa*    : ${counts.failed}\n` +
            `📝 *Dengan Bio*         : ${counts.withBio}\n\n` +
            `📁 *Sumber*             : ${sourceLabel}`;

        try {
            await sock.sendMessage(
                m.chat,
                {
                    edit: statusMsg.key,
                    text
                }
            );
        } catch {}
    };

    await updateProgressMessage(
        validNumbers[0],
        true
    );

    // ======================================
    // NUMBER PROCESSING
    // ======================================

    for (
        let i = 0;
        i < total;
        i += CONCURRENCY
    ) {
        const slice = validNumbers.slice(
            i,
            i + CONCURRENCY
        );

        await Promise.all(
            slice.map(async (num, idxOffset) => {
                const targetIndex = i + idxOffset;

                let itemResult = {
                    number: num,
                    registered: false,
                    registrationStatus: "unknown",
                    accountType: "unknown",
                    bio: null,
                    setAt: null,
                    metaBusiness: false,
                    businessInfo: null,
                    jamPercentage: 0,
                    error: null
                };

                try {
                    // ------------------------------
                    // REGISTRATION CHECK
                    // ------------------------------

                    const regCheck =
                        await checkNumberRegistered(
                            sock,
                            num
                        );

                    const registrationStatus =
                        getRegistrationStatus(regCheck);

                    itemResult.registrationStatus =
                        registrationStatus;

                    itemResult.registered =
                        registrationStatus === "registered";

                    if (registrationStatus === "unregistered") {
                        itemResult.error = null;
                        results[targetIndex] = itemResult;
                        processedCount++;

                        await updateProgressMessage(num);
                        return;
                    }

                    if (registrationStatus === "unknown") {
                        itemResult.error =
                            regCheck?.error ||
                            "Status registrasi tidak dapat dipastikan";

                        results[targetIndex] = itemResult;
                        processedCount++;

                        await updateProgressMessage(num);
                        return;
                    }

                    // ------------------------------
                    // REGISTERED NUMBER
                    // ------------------------------

                    const jid =
                        regCheck.jid ||
                        `${num}@s.whatsapp.net`;

                    // ------------------------------
                    // BIO INFORMATION
                    // ------------------------------

                    const bioInfo = await checkBioData(
                        sock,
                        jid
                    );

                    itemResult.bio = bioInfo.bio || null;
                    itemResult.setAt = bioInfo.setAt;

                    // ------------------------------
                    // BUSINESS INFORMATION
                    // ------------------------------

                    try {
                        const businessCheck =
                            await checkMetaBusiness(
                                sock,
                                jid
                            );

                        itemResult.metaBusiness =
                            Boolean(businessCheck?.isBusiness);

                        itemResult.businessInfo =
                            businessCheck || null;

                        itemResult.accountType =
                            businessCheck?.accountType ||
                            (
                                itemResult.metaBusiness
                                    ? "business"
                                    : "unknown"
                            );

                    } catch (error) {
                        itemResult.accountType = "unknown";
                        itemResult.businessInfo = null;
                    }

                    // ------------------------------
                    // SCORE
                    // ------------------------------

                    itemResult.jamPercentage =
                        getJamPercentage(
                            itemResult.bio,
                            itemResult.setAt,
                            itemResult.metaBusiness
                        );

                } catch (error) {
                    itemResult.registrationStatus = "unknown";
                    itemResult.registered = false;
                    itemResult.accountType = "unknown";
                    itemResult.error =
                        error.message || "Pemeriksaan gagal";
                }

                results[targetIndex] = itemResult;

                processedCount++;

                await updateProgressMessage(num);
            })
        );

        if (i + CONCURRENCY < total) {
            await new Promise(
                resolve => setTimeout(resolve, 600)
            );
        }
    }

    await updateProgressMessage(
        validNumbers[total - 1],
        true
    );

    // ======================================
    // GENERATE RESULT FILE
    // ======================================

    const filename = createBioResultFile(
        results,
        total,
        sourceLabel
    );

    try {
        const fileBuffer = fs.readFileSync(filename);

        const counts = getResultCounts(results);

        const sender = String(m.sender || "")
            .split("@")[0];

        await sock.sendMessage(
            m.chat,
            {
                document: fileBuffer,
                mimetype: "text/plain",
                fileName: `hasil_cekbio_${Date.now()}.txt`,
                caption:
                    `📋 *HASIL CEK BIO WHATSAPP*\n\n` +
                    `👤 *Request by* : @${sender}\n` +
                    `📊 *Total* : ${total} nomor\n\n` +
                    `✅ *Terdaftar* : ${counts.registered}\n` +
                    `   ├ 🏢 *WA Business* : ${counts.business}\n` +
                    `   ├ 👤 *WA Personal* : ${counts.personal}\n` +
                    `   └ ❔ *Tipe Unknown* : ${counts.unknownType}\n\n` +
                    `❌ *Tidak terdaftar* : ${counts.unregistered}\n` +
                    `⚠️ *Gagal diperiksa* : ${counts.failed}\n` +
                    `📝 *Dengan bio* : ${counts.withBio}\n\n` +
                    `🕒 ${new Date().toLocaleString(
                        "id-ID",
                        { timeZone: "Asia/Jakarta" }
                    )} WIB`,
                mentions: m.sender ? [m.sender] : []
            },
            {
                quoted: m.raw
            }
        );

    } finally {
        try {
            if (fs.existsSync(filename)) {
                fs.unlinkSync(filename);
            }
        } catch {}
    }
}

// ==========================================
// QUEUE WORKER
// ==========================================

async function runQueueWorker() {
    if (queueState.processing) return;

    queueState.processing = true;

    try {
        while (queueState.list.length > 0) {
            const currentJob = queueState.list.shift();

            queueState.activeJob = currentJob;

            try {
                await processBioJob(currentJob);
            } catch (err) {
                console.error(
                    "[CEKBIO QUEUE JOB ERROR]",
                    err
                );

                try {
                    await currentJob.m.reply(
                        `❌ Gagal memproses cekbio:\n${err.message}`
                    );
                } catch {}
            } finally {
                queueState.activeJob = null;
            }
        }
    } finally {
        queueState.processing = false;

        // Menangani job baru yang masuk ketika worker selesai
        if (queueState.list.length > 0) {
            runQueueWorker();
        }
    }
}

// ==========================================
// PLUGIN
// ==========================================

module.exports = {
    name: "Cek Bio WhatsApp",
    command: ["cekbio"],
    category: "Tools",

    async run(
        sock,
        m,
        {
            text,
            prefix,
            isOwner,
            isPremium
        }
    ) {
        try {
            // ------------------------------
            // PREVENT DUPLICATE QUEUE
            // ------------------------------

            const alreadyQueued =
                queueState.activeJob?.sender === m.sender ||
                queueState.list.some(
                    item => item.sender === m.sender
                );

            if (alreadyQueued && !isOwner) {
                return m.reply(
                    `⚠️ Permintaan *cekbio* kamu masih dalam antrean atau sedang diproses.\n` +
                    `Silakan tunggu hingga selesai terlebih dahulu.`
                );
            }

            // ------------------------------
            // READ INPUT
            // ------------------------------

            let validNumbers = [];
            let sourceLabel = "Input Teks";

            if (
                m.quoted &&
                m.quoted.mtype === "documentMessage"
            ) {
                const fileBuffer =
                    await m.quoted.download();

                if (!fileBuffer || !fileBuffer.length) {
                    return m.reply(
                        "❌ Gagal membaca file dokumen."
                    );
                }

                validNumbers =
                    parseNumbersFromBuffer(fileBuffer);

                sourceLabel = "File Dokumen";

            } else if (text) {
                validNumbers =
                    parseNumbersFromBuffer(
                        Buffer.from(text, "utf8")
                    );
            }

            if (!validNumbers.length) {
                return m.reply(
                    `❌ Format salah atau tidak ada nomor valid!\n\n` +
                    `*Contoh:*\n` +
                    `• ${prefix}cekbio 628123456789\n` +
                    `• ${prefix}cekbio 628123456789 08987654321\n` +
                    `• Reply file .txt dengan perintah *${prefix}cekbio*\n\n` +
                    `ℹ️ _Akses Free: maksimal ${FREE_USER_LIMIT} nomor per antrean._`
                );
            }

            // ------------------------------
            // FREE USER LIMIT
            // ------------------------------

            const originalCount = validNumbers.length;

            if (
                !isOwner &&
                !isPremium &&
                validNumbers.length > FREE_USER_LIMIT
            ) {
                validNumbers = validNumbers.slice(
                    0,
                    FREE_USER_LIMIT
                );
            }

            // ------------------------------
            // QUEUE POSITION
            // ------------------------------

            const queuePosition =
                queueState.list.length +
                (queueState.processing ? 1 : 0);

            const initialText =
                queuePosition > 0
                    ? `🕒 *MASUK ANTREAN (#${queuePosition})*\n` +
                      `📊 *Total:* ${validNumbers.length} nomor\n` +
                      `📁 *Sumber:* ${sourceLabel}\n\n` +
                      `_Menunggu antrean di depan selesai..._`
                    : `⏳ Memulai pengecekan *0/${validNumbers.length}* nomor...\n` +
                      `📁 Sumber: ${sourceLabel}`;

            const statusMsg = await sock.sendMessage(
                m.chat,
                {
                    text: initialText
                },
                {
                    quoted: m.raw
                }
            );

            // ------------------------------
            // ADD JOB
            // ------------------------------

            queueState.list.push({
                sock,
                m,
                sender: m.sender,
                validNumbers,
                sourceLabel,
                statusMsg
            });

            if (originalCount > validNumbers.length) {
                console.log(
                    `[CEKBIO] ${m.sender} dibatasi dari ${originalCount} menjadi ${validNumbers.length} nomor.`
                );
            }

            runQueueWorker();

        } catch (err) {
            console.error("[CEKBIO ERROR]", err);

            await m.reply(
                `❌ Gagal memproses cekbio:\n${err.message}`
            );
        }
    }
};


