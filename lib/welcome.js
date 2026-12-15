const { getGroupConfig } = require("./groub");

const recentWelcomes = new Map();

function fitFont(ctx, text, maxWidth, startSize, weight = "bold") {
    let size = startSize;
    while (size > 20) {
        ctx.font = `${weight} ${size}px "DejaVu Sans", sans-serif`;
        if (ctx.measureText(text).width <= maxWidth) break;
        size -= 4;
    }
    return size;
}

function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

async function createWelcomeCanvas({ name, number, groupName, memberCount, avatarBuffer }) {
    const { createCanvas, loadImage } = require("@napi-rs/canvas");
    const W = 1200;
    const H = 675;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#FFF3D6";
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = "rgba(0,0,0,0.08)";
    for (let y = 18; y < H; y += 36) {
        for (let x = 18 + ((y / 36) % 2) * 18; x < W; x += 36) {
            ctx.beginPath();
            ctx.arc(x, y, 4, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    ctx.fillStyle = "#FF5D8F";
    ctx.beginPath();
    ctx.arc(60, 40, 170, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#4CC9F0";
    ctx.beginPath();
    ctx.arc(1160, 640, 190, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFD60A";
    ctx.beginPath();
    ctx.arc(1140, 60, 110, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#FFD60A";
    ctx.beginPath();
    ctx.arc(50, 640, 100, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#111111";
    roundRect(ctx, 76, 66, W - 140, H - 120, 36);
    ctx.fill();
    ctx.fillStyle = "#FFFFFF";
    roundRect(ctx, 60, 50, W - 140, H - 120, 36);
    ctx.fill();
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#111111";
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    ctx.save();
    ctx.translate(W / 2, 140);
    ctx.rotate(-0.02);
    ctx.fillStyle = "#FFD60A";
    roundRect(ctx, -300, -52, 600, 104, 18);
    ctx.fill();
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 92px "DejaVu Sans", sans-serif';
    ctx.fillText("WELCOME", 0, 6);
    ctx.restore();

    const avatarX = W / 2;
    const avatarY = 340;
    const avatarR = 105;

    ctx.fillStyle = "#111111";
    ctx.beginPath();
    ctx.arc(avatarX + 10, avatarY + 10, avatarR + 8, 0, Math.PI * 2);
    ctx.fill();

    let avatarDrawn = false;
    if (avatarBuffer && avatarBuffer.length > 0) {
        try {
            const img = await loadImage(avatarBuffer);
            ctx.save();
            ctx.beginPath();
            ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
            ctx.clip();
            const scale = Math.max((avatarR * 2) / img.width, (avatarR * 2) / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.drawImage(img, avatarX - dw / 2, avatarY - dh / 2, dw, dh);
            ctx.restore();
            avatarDrawn = true;
        } catch {}
    }
    if (!avatarDrawn) {
        const colors = ["#FF5D8F", "#4CC9F0", "#FFD60A", "#7B2FBE", "#17BF63"];
        const seed = String(number || name || "R").split("").reduce((a, c) => a + c.charCodeAt(0), 0);
        ctx.fillStyle = colors[seed % colors.length];
        ctx.beginPath();
        ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.font = 'bold 110px "DejaVu Sans", sans-serif';
        ctx.fillText(String(name || "R").trim().charAt(0).toUpperCase() || "R", avatarX, avatarY + 6);
    }
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#111111";
    ctx.beginPath();
    ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
    ctx.stroke();

    const displayName = String(name || number || "Member Baru").slice(0, 32);
    ctx.fillStyle = "#111111";
    fitFont(ctx, displayName, 900, 58);
    ctx.fillText(displayName, W / 2, 492);

    const groupText = `di ${String(groupName || "grup ini").slice(0, 48)}`;
    ctx.fillStyle = "#444444";
    fitFont(ctx, groupText, 900, 36, "normal");
    ctx.fillText(groupText, W / 2, 540);

    if (memberCount) {
        const pillText = `Member ke-${memberCount}`;
        ctx.font = 'bold 30px "DejaVu Sans", sans-serif';
        const pillW = ctx.measureText(pillText).width + 56;
        ctx.fillStyle = "#FF5D8F";
        roundRect(ctx, W / 2 - pillW / 2, 568, pillW, 50, 25);
        ctx.fill();
        ctx.lineWidth = 5;
        ctx.strokeStyle = "#111111";
        ctx.stroke();
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(pillText, W / 2, 594);
    }

    return canvas.toBuffer("image/png");
}

async function fetchAvatar(sock, jid) {
    try {
        const url = await sock.profilePictureUrl(jid, "image");
        if (!url) return null;
        const res = await fetch(url);
        if (!res.ok) return null;
        return Buffer.from(await res.arrayBuffer());
    } catch {
        return null;
    }
}

function participantJid(participant) {
    if (!participant) return "";
    if (typeof participant === "string") return participant;
    return participant.phoneNumber || participant.id || participant.jid || "";
}

async function sendWelcome(sock, groupJid, participant, metadata) {
    const jid = participantJid(participant);
    if (!jid || jid.endsWith("@lid")) return false;
    const number = jid.split("@")[0].replace(/\D/g, "");
    if (!number) return false;

    const meta = metadata || await sock.groupMetadata(groupJid).catch(() => null);
    const groupName = meta?.subject || "grup ini";
    const participants = meta?.participants || [];
    const found = participants.find((p) => participantJid(p) === jid || p.id === jid);
    const name = found?.notify || found?.name || participant?.notify || participant?.name || number;
    const memberCount = participants.length || null;
    const avatarBuffer = await fetchAvatar(sock, jid);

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
            const jid = participantJid(participant);
            const number = jid.split("@")[0].replace(/\D/g, "");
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
