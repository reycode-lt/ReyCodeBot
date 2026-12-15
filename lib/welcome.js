const { getGroupConfig } = require("./groub");
const { createProfileCanvas, cleanText } = require("./meCanvas");

const recentWelcomes = new Map();

async function createWelcomeCanvas({ name, number, groupName, memberCount, avatarBuffer }) {
    return createProfileCanvas({
        mode: "welcome",
        name,
        number,
        groupName,
        memberCount,
        avatarBuffer,
        role: "Member Baru",
        about: "Tersedia"
    });
}

function withTimeout(promise, ms = 6000) {
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))
    ]);
}

function participantJid(participant) {
    if (!participant) return "";
    if (typeof participant === "string") return participant;
    return participant.phoneNumber || participant.id || participant.jid || participant.lid || "";
}

async function candidateJids(sock, participant) {
    const raw = typeof participant === "object" && participant ? participant : {};
    const list = [
        raw.phoneNumber,
        raw.phoneJid,
        raw.participantAlt,
        raw.remoteJidAlt,
        participantJid(participant),
        raw.id,
        raw.jid,
        raw.lid
    ].filter((v) => typeof v === "string" && v.includes("@"));
    const out = [];
    for (const jid of list) {
        const clean = jid.replace(/:\d+(?=@)/, "");
        if (!out.includes(clean)) out.push(clean);
        if (clean.endsWith("@lid") && sock.signalRepository?.lidMapping?.getPNForLID) {
            try {
                const pn = await withTimeout(sock.signalRepository.lidMapping.getPNForLID(clean), 3000);
                if (pn) {
                    const pnJid = String(pn).includes("@") ? String(pn).replace(/:\d+(?=@)/, "") : `${String(pn).replace(/\D/g, "")}@s.whatsapp.net`;
                    if (!out.includes(pnJid)) out.unshift(pnJid);
                }
            } catch {}
        }
    }
    return out.sort((a, b) => Number(b.endsWith("@s.whatsapp.net")) - Number(a.endsWith("@s.whatsapp.net")));
}

async function fetchAvatar(sock, jids) {
    for (const jid of jids) {
        for (const type of ["image", "preview"]) {
            try {
                const url = await withTimeout(sock.profilePictureUrl(jid, type), 6000);
                if (!url) continue;
                const res = await withTimeout(fetch(url), 8000);
                if (!res.ok) continue;
                const buf = Buffer.from(await withTimeout(res.arrayBuffer(), 8000));
                if (buf.length > 100) return buf;
            } catch {}
        }
    }
    return null;
}

async function sendWelcome(sock, groupJid, participant, metadata) {
    const meta = metadata || await sock.groupMetadata(groupJid).catch(() => null);
    const groupName = meta?.subject || "grup ini";
    const participants = meta?.participants || [];
    const rawJid = participantJid(participant);
    const found = participants.find((p) => {
        const ids = [p.phoneNumber, p.id, p.jid, p.lid].filter(Boolean);
        return ids.includes(rawJid) || (typeof participant === "object" && participant && ids.some((id) => [participant.phoneNumber, participant.id, participant.jid, participant.lid].includes(id)));
    });
    const merged = { ...(found || {}), ...(typeof participant === "object" && participant ? participant : {}) };
    if (!merged.phoneNumber && found?.phoneNumber) merged.phoneNumber = found.phoneNumber;
    if (!merged.id && rawJid) merged.id = rawJid;
    const jids = await candidateJids(sock, merged);
    const phoneJid = jids.find((j) => j.endsWith("@s.whatsapp.net"));
    const jid = phoneJid || jids[0] || rawJid;
    if (!jid) return false;
    const number = phoneJid ? phoneJid.split("@")[0].replace(/\D/g, "") : String(merged.phoneNumber || "").split("@")[0].replace(/\D/g, "");
    if (!number) return false;
    const name = cleanText(found?.notify || found?.name || merged.notify || merged.name || "", "") || number;
    const memberCount = participants.length || null;
    const avatarBuffer = await fetchAvatar(sock, jids);

    const image = await createWelcomeCanvas({ name, number, groupName, memberCount, avatarBuffer });
    const caption =
        `🎉 *WELCOME* 🎉\n` +
        `Halo @${number}, selamat datang di *${groupName}*!\n` +
        `Kenalan dulu ya, jangan lupa baca aturan grup 🤍`;
    await sock.sendMessage(groupJid, { image, caption, mentions: [jid] });
    return true;
}

async function handleGroupParticipants(sock, update) {
    try {
        const { id, participants, action } = update || {};
        if (!id || !id.endsWith("@g.us") || action !== "add") return;
        if (!Array.isArray(participants) || participants.length === 0) return;
        const cfg = getGroupConfig(id);
        if (!cfg.welcome) return;

        const botNumber = String(sock.user?.id || "").split(":")[0].split("@")[0].replace(/\D/g, "");
        const metadata = await sock.groupMetadata(id).catch(() => null);

        for (const participant of participants.slice(0, 10)) {
            const jids = await candidateJids(sock, participant);
            const phoneJid = jids.find((j) => j.endsWith("@s.whatsapp.net"));
            const number = phoneJid ? phoneJid.split("@")[0].replace(/\D/g, "") : "";
            if (!number || number === botNumber) continue;
            const key = `${id}:${number}`;
            const now = Date.now();
            if (now - (recentWelcomes.get(key) || 0) < 60000) continue;
            recentWelcomes.set(key, now);
            await sendWelcome(sock, id, participant, metadata).catch((err) => {
                console.error("[WELCOME ERROR]", err.message || err);
            });
        }
    } catch (err) {
        console.error("[WELCOME ERROR]", err.message || err);
    }
}

module.exports = { createWelcomeCanvas, sendWelcome, handleGroupParticipants };
