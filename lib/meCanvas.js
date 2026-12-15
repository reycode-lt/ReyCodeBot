function cleanText(value, fallback = "") {
    const cleaned = String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\p{Extended_Pictographic}/gu, "")
        .replace(/[^\p{L}\p{N}\s._\-+@()&'’/|:•…]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
    return cleaned || fallback;
}

function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function burst(ctx, cx, cy, rx, ry, spikes, fill) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
        const a = (i / (spikes * 2)) * Math.PI * 2;
        const f = i % 2 === 0 ? 1 : 0.90;
        const x = cx + Math.cos(a) * rx * f;
        const y = cy + Math.sin(a) * ry * f;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
}

function star(ctx, cx, cy, r, fill) {
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i / 10) * Math.PI * 2;
        const rad = i % 2 === 0 ? r : r * 0.45;
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
}

function halftone(ctx, x0, y0, w, h, color) {
    ctx.fillStyle = color;
    for (let y = y0; y < y0 + h; y += 22) {
        for (let x = x0 + (((y - y0) / 22) % 2) * 11; x < x0 + w; x += 22) {
            ctx.beginPath();
            ctx.arc(x, y, 3.2, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function fit(ctx, text, maxW, size, weight) {
    let s = size;
    while (s > 16) {
        ctx.font = `${weight || "bold"} ${s}px "DejaVu Sans", sans-serif`;
        if (ctx.measureText(text).width <= maxW) break;
        s -= 3;
    }
    return s;
}

function wrap(ctx, text, maxW, maxLines) {
    const words = String(text || "").split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = "";
    for (const w of words) {
        const t = cur ? cur + " " + w : w;
        if (ctx.measureText(t).width > maxW && cur) {
            lines.push(cur);
            cur = w;
            if (lines.length >= maxLines) break;
        } else cur = t;
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines && words.join(" ").length > lines.join(" ").length) {
        lines[maxLines - 1] = lines[maxLines - 1].replace(/\s*\S*$/, "") + "…";
    }
    return lines.length ? lines : ["-"];
}

function ribbon(ctx, x, y, w, h, fill) {
    ctx.beginPath();
    ctx.moveTo(x, y + 6);
    ctx.lineTo(x + 26, y + h / 2);
    ctx.lineTo(x, y + h - 6);
    ctx.lineTo(x + 18, y + h);
    ctx.lineTo(x + w - 18, y + h);
    ctx.lineTo(x + w, y + h - 6);
    ctx.lineTo(x + w - 26, y + h / 2);
    ctx.lineTo(x + w, y + 6);
    ctx.lineTo(x + w - 18, y);
    ctx.lineTo(x + 18, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
}

function waIcon(ctx, cx, cy, r) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = "#25D366";
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `bold ${Math.round(r * 1.15)}px "DejaVu Sans", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("☎", cx, cy + 2);
}

function fmtNumber(n) {
    const d = String(n || "").replace(/\D/g, "");
    if (d.startsWith("62") && d.length > 4) {
        const rest = d.slice(2);
        return "+62 " + rest.replace(/(\d{3})(\d{4})(\d+)/, "$1-$2-$3");
    }
    return "+" + d;
}

async function createMeCanvas(data) {
    const { createCanvas, loadImage } = require("@napi-rs/canvas");
    const W = 1600;
    const H = 1067;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    const name = cleanText(data.name, "") || cleanText(data.number, "Pengguna");
    const number = String(data.number || "");
    const about = cleanText(data.about, "Tersedia");
    const role = cleanText(data.role, "Member");
    const now = data.now || new Date();
    const dateStr = now.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).replace(".", ":");

    ctx.fillStyle = "#F7EFDD";
    ctx.fillRect(0, 0, W, H);
    halftone(ctx, 70, 130, 260, 820, "rgba(190,140,90,0.35)");
    halftone(ctx, 1290, 130, 250, 820, "rgba(190,140,90,0.35)");
    halftone(ctx, 70, 960, 1460, 60, "rgba(190,140,90,0.30)");

    ctx.lineWidth = 7;
    ctx.strokeStyle = "#111111";
    rr(ctx, 62, 34, W - 124, H - 68, 34);
    ctx.stroke();

    ctx.save();
    rr(ctx, 62, 34, W - 124, H - 68, 34);
    ctx.clip();
    ctx.beginPath();
    ctx.moveTo(62, 34);
    ctx.lineTo(1030, 34);
    ctx.lineTo(965, 128);
    ctx.lineTo(62, 128);
    ctx.closePath();
    ctx.fillStyle = "#2E5E8C";
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    halftone(ctx, 700, 44, 300, 74, "rgba(255,255,255,0.18)");
    ctx.restore();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = 'bold 62px "DejaVu Sans", sans-serif';
    ctx.lineWidth = 10;
    ctx.strokeStyle = "#111111";
    ctx.strokeText("CANVAS • PROFIL AKUN", 105, 84);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("CANVAS • PROFIL AKUN", 105, 84);
    star(ctx, 102, 140, 24, "#FFD60A");
    star(ctx, 145, 158, 13, "#FFD60A");
    star(ctx, 960, 58, 16, "#FFD60A");

    burst(ctx, 1335, 82, 205, 44, 14, "#FFFFFF");
    ctx.fillStyle = "#FFD60A";
    ctx.beginPath();
    ctx.moveTo(1240, 112);
    ctx.lineTo(1430, 112);
    ctx.lineTo(1400, 128);
    ctx.lineTo(1270, 128);
    ctx.closePath();
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 34px "DejaVu Sans", sans-serif';
    ctx.fillText("REYCODE • BOT", 1335, 82);

    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(805, 150);
    ctx.lineTo(805, 955);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(62, 955);
    ctx.lineTo(W - 62, 955);
    ctx.stroke();

    const ax = 320;
    const ay = 285;
    const ar = 118;
    for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const len = i % 2 === 0 ? 52 : 30;
        ctx.beginPath();
        ctx.moveTo(ax + Math.cos(a) * (ar + 8), ay + Math.sin(a) * (ar + 8));
        ctx.lineTo(ax + Math.cos(a) * (ar + 8 + len), ay + Math.sin(a) * (ar + 8 + len));
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#111111";
        ctx.stroke();
    }
    let drawn = false;
    if (data.avatarBuffer && data.avatarBuffer.length) {
        try {
            const img = await loadImage(data.avatarBuffer);
            ctx.save();
            ctx.beginPath();
            ctx.arc(ax, ay, ar, 0, Math.PI * 2);
            ctx.clip();
            ctx.fillStyle = "#FFFFFF";
            ctx.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
            const scale = Math.max((ar * 2) / img.width, (ar * 2) / img.height);
            ctx.drawImage(img, ax - (img.width * scale) / 2, ay - (img.height * scale) / 2, img.width * scale, img.height * scale);
            ctx.restore();
            drawn = true;
        } catch {}
    }
    if (!drawn) {
        ctx.beginPath();
        ctx.arc(ax, ay, ar, 0, Math.PI * 2);
        ctx.fillStyle = "#4CC9F0";
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.font = 'bold 120px "DejaVu Sans", sans-serif';
        ctx.textAlign = "center";
        ctx.fillText((name.match(/[A-Za-z0-9]/)?.[0] || "R").toUpperCase(), ax, ay + 6);
    }
    ctx.beginPath();
    ctx.arc(ax, ay, ar, 0, Math.PI * 2);
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#111111";
    ctx.stroke();

    ctx.textAlign = "left";
    fit(ctx, name, 660, 78);
    ctx.lineWidth = 12;
    ctx.strokeStyle = "#111111";
    ctx.strokeText(name, 185, 448);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(name, 185, 448);

    ctx.font = 'bold 40px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#111111";
    const handle = "@" + number;
    ctx.fillText(handle, 190, 508);
    const hw = ctx.measureText(handle).width;
    star(ctx, 190 + hw + 38, 506, 24, "#35B6E8");
    ctx.fillStyle = "#FFFFFF";
    ctx.font = 'bold 30px "DejaVu Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText("✓", 190 + hw + 38, 508);
    ctx.textAlign = "left";

    ribbon(ctx, 185, 534, 440, 56, "#A8D8EA");
    ctx.fillStyle = "#111111";
    fit(ctx, `${role} • Akun Aktif`, 380, 36);
    ctx.fillText(`${role} • Akun Aktif`, 225, 564);

    burst(ctx, 252, 632, 78, 34, 12, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 40px "DejaVu Sans", sans-serif';
    ctx.fillText("BIO!", 252, 634);
    star(ctx, 182, 620, 13, "#FFD60A");
    star(ctx, 322, 620, 13, "#FFD60A");
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    wrap(ctx, about, 560, 2).forEach((line, i) => ctx.fillText(line, 195, 682 + i * 40));

    burst(ctx, 330, 772, 190, 40, 14, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 42px "DejaVu Sans", sans-serif';
    ctx.fillText("DETAIL AKUN", 330, 774);
    ctx.textAlign = "left";

    const rows = [
        ["calendar", `Role: ${role}`],
        ["mail", `Nomor: ${fmtNumber(number)}`],
        ["wa", `WhatsApp: ${fmtNumber(number)}`],
        ["wa", `Status WA: ${about.length > 28 ? about.slice(0, 28) + "…" : about}`]
    ];
    const detailY = 828;
    rows.forEach(([icon, text], i) => {
        const y = detailY + i * 38;
        drawDetailIcon(ctx, icon, 218, y);
        ctx.textAlign = "left";
        ctx.fillStyle = "#111111";
        fit(ctx, text, 520, 32, "normal");
        ctx.fillText(text, 262, y);
    });

    rr(ctx, 838, 150, 668, 800, 26);
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();

    burst(ctx, 1172, 212, 300, 52, 16, "#7ED957");
    ctx.textAlign = "center";
    fit(ctx, "INFORMASI WHATSAPP", 520, 48);
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#111111";
    ctx.strokeText("INFORMASI WHATSAPP", 1150, 214);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("INFORMASI WHATSAPP", 1150, 214);
    waIcon(ctx, 1432, 212, 34);

    ctx.fillStyle = "#DFF5D2";
    ctx.fillRect(872, 282, 600, 262);
    halftone(ctx, 872, 282, 600, 262, "rgba(90,160,90,0.18)");
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.strokeRect(872, 282, 600, 262);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    fit(ctx, "STATUS & AKTIVITAS WA", 500, 42);
    ctx.fillText("STATUS & AKTIVITAS WA", 940, 322);
    ctx.beginPath();
    ctx.arc(918, 378, 17, 0, Math.PI * 2);
    ctx.fillStyle = "#3ECF4E";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    ctx.fillText("Status: Aktif", 950, 380);
    ctx.font = 'bold 34px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#5B9BD5"; ctx.beginPath(); ctx.arc(1212, 378, 18, 0, Math.PI * 2); ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#111111"; ctx.stroke(); ctx.fillStyle = "#FFFFFF"; ctx.textAlign = "center"; ctx.fillText("✓", 1212, 380); ctx.textAlign = "left"; ctx.fillStyle = "#111111";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    fit(ctx, `Role: ${role}`, 230, 34, "normal");
    ctx.fillText(`Role: ${role}`, 1240, 380);
    ctx.font = 'bold 34px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#FFC93C"; rr(ctx, 900, 414, 34, 30, 6); ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#111111"; ctx.stroke(); ctx.beginPath(); ctx.arc(917, 414, 12, Math.PI, 0); ctx.stroke(); ctx.fillStyle = "#111111";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    ctx.fillText("Terakhir Terlihat:", 950, 424);
    fit(ctx, `Hari ini, ${dateStr} • ${timeStr} WIB`, 500, 34, "normal"); ctx.fillText(`Hari ini, ${dateStr} • ${timeStr} WIB`, 950, 460);
    ctx.font = 'bold 34px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#FFFFFF"; rr(ctx, 898, 488, 40, 30, 12); ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#111111"; ctx.stroke(); ctx.fillStyle = "#111111"; ctx.textAlign = "center"; ctx.fillText("…", 918, 504); ctx.textAlign = "left";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    ctx.font = '34px "DejaVu Sans", sans-serif'; ctx.fillText("Tentang:", 950, 492);
    wrap(ctx, about, 500, 1).forEach((line) => ctx.fillText(line, 950, 522));

    burst(ctx, 1172, 590, 240, 38, 12, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.font = 'bold 40px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#111111";
    ctx.fillText("KONTAK WHATSAPP", 1172, 592);

    ribbon(ctx, 862, 634, 620, 92, "#A9E5A0");
    halftone(ctx, 880, 642, 580, 76, "rgba(90,160,90,0.20)");
    waIcon(ctx, 938, 680, 36);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 44px "DejaVu Sans", sans-serif';
    fit(ctx, "Chat via WhatsApp", 460, 44); ctx.fillText("Chat via WhatsApp", 992, 668);
    ctx.font = '28px "DejaVu Sans", sans-serif';
    fit(ctx, `Klik untuk membuka chat WA • wa.me/${number}`, 430, 28, "normal"); ctx.fillText(`Klik untuk membuka chat WA • wa.me/${number}`, 992, 706);

    burst(ctx, 1172, 768, 205, 38, 12, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 40px "DejaVu Sans", sans-serif';
    ctx.fillText("PENGATURAN WA", 1172, 770);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.font = '34px "DejaVu Sans", sans-serif';
    ctx.fillText("⚙", 895, 820);
    ctx.fillText("Notifikasi: Aktif", 945, 820);
    ctx.fillStyle = "#FFC93C"; ctx.beginPath(); ctx.arc(912, 848, 16, Math.PI, 0); ctx.lineTo(928, 864); ctx.lineTo(896, 864); ctx.closePath(); ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = "#111111"; ctx.stroke(); ctx.fillStyle = "#111111";
    fit(ctx, `Nomor: ${fmtNumber(number)}`, 480, 34, "normal");
    ctx.fillText(`Nomor: ${fmtNumber(number)}`, 945, 854);

    ctx.fillStyle = "#111111";
    rr(ctx, 972, 884, 400, 62, 18);
    ctx.fill();
    ctx.fillStyle = "#5B9BD5";
    rr(ctx, 964, 876, 400, 62, 18);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.font = 'bold 46px "DejaVu Sans", sans-serif';
    ctx.lineWidth = 8;
    ctx.strokeText("Edit Profil!", 1164, 909);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("Edit Profil!", 1164, 909);

    ctx.fillStyle = "#111111";
    ctx.font = '28px "DejaVu Sans", sans-serif';
    ctx.fillText("Catatan: Canvas profil akun WhatsApp kamu • ReyCodeBot", W / 2, 992);

    return canvas.toBuffer("image/png");
}

function drawDetailIcon(ctx, icon, cx, cy) {
    if (icon === "wa") return waIcon(ctx, cx, cy, 24);
    ctx.fillStyle = icon === "calendar" ? "#FFFFFF" : "#FFD60A";
    rr(ctx, cx - 24, cy - 20, 48, 40, 6);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    if (icon === "calendar") {
        ctx.fillStyle = "#E63946";
        ctx.fillRect(cx - 24, cy - 20, 48, 13);
        ctx.fillStyle = "#111111";
        ctx.font = 'bold 22px "DejaVu Sans", sans-serif';
        ctx.textAlign = "center";
        ctx.fillText("▦", cx, cy + 10);
        ctx.textAlign = "left";
    } else {
        ctx.beginPath();
        ctx.moveTo(cx - 24, cy - 20);
        ctx.lineTo(cx, cy + 4);
        ctx.lineTo(cx + 24, cy - 20);
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#111111";
        ctx.stroke();
    }
}

module.exports = { createMeCanvas };
