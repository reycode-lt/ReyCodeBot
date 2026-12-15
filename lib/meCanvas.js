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
        const f = i % 2 === 0 ? 1 : 0.92;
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
    for (let y = y0; y < y0 + h; y += 24) {
        for (let x = x0 + (((y - y0) / 24) % 2) * 12; x < x0 + w; x += 24) {
            ctx.beginPath();
            ctx.arc(x, y, 3.4, 0, Math.PI * 2);
            ctx.fill();
        }
    }
}

function fit(ctx, text, maxW, size, weight = "bold") {
    let s = size;
    while (s > 18) {
        ctx.font = `${weight} ${s}px "DejaVu Sans", sans-serif`;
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
    ctx.moveTo(x, y + 8);
    ctx.lineTo(x + 30, y + h / 2);
    ctx.lineTo(x, y + h - 8);
    ctx.lineTo(x + 22, y + h);
    ctx.lineTo(x + w - 22, y + h);
    ctx.lineTo(x + w, y + h - 8);
    ctx.lineTo(x + w - 30, y + h / 2);
    ctx.lineTo(x + w, y + 8);
    ctx.lineTo(x + w - 22, y);
    ctx.lineTo(x + 22, y);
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
    ctx.font = `bold ${Math.round(r * 1.1)}px "DejaVu Sans", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("☎", cx, cy + 2);
    ctx.textAlign = "left";
}

function fmtNumber(n) {
    const d = String(n || "").replace(/\D/g, "");
    if (d.startsWith("62") && d.length > 4) {
        const rest = d.slice(2);
        return "+62 " + rest.replace(/(\d{3})(\d{4})(\d+)/, "$1-$2-$3");
    }
    return "+" + d;
}

function checkBadge(ctx, cx, cy, r) {
    star(ctx, cx, cy, r, "#35B6E8");
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `bold ${Math.round(r * 1.1)}px "DejaVu Sans", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("✓", cx, cy + 1);
    ctx.textAlign = "left";
}

function detailIcon(ctx, icon, cx, cy) {
    if (icon === "wa") return waIcon(ctx, cx, cy, 20);
    ctx.fillStyle = icon === "calendar" ? "#FFFFFF" : icon === "mail" ? "#FFD60A" : "#A8D8EA";
    rr(ctx, cx - 23, cy - 17, 46, 34, 7);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    if (icon === "calendar") {
        ctx.fillStyle = "#E63946";
        ctx.fillRect(cx - 23, cy - 17, 46, 12);
        ctx.fillStyle = "#111111";
        ctx.font = 'bold 24px "DejaVu Sans", sans-serif';
        ctx.fillText("▦", cx, cy + 10);
    } else if (icon === "mail") {
        ctx.beginPath();
        ctx.moveTo(cx - 23, cy - 17);
        ctx.lineTo(cx, cy + 5);
        ctx.lineTo(cx + 23, cy - 17);
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#111111";
        ctx.stroke();
    } else {
        ctx.fillStyle = "#111111";
        ctx.font = 'bold 28px "DejaVu Sans", sans-serif';
        ctx.fillText(icon === "group" ? "◎" : "★", cx, cy + 1);
    }
    ctx.textAlign = "left";
}

async function createProfileCanvas(data = {}) {
    const { createCanvas, loadImage } = require("@napi-rs/canvas");
    const W = 1920;
    const H = 1280;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    const welcome = data.mode === "welcome";
    const name = cleanText(data.name, "") || cleanText(data.number, "Pengguna");
    const number = String(data.number || "").replace(/\D/g, "");
    const about = cleanText(data.about, "Tersedia");
    const role = cleanText(data.role, welcome ? "Member Baru" : "Member");
    const groupName = cleanText(data.groupName, "grup ini");
    const memberCount = data.memberCount ? String(data.memberCount) : "";
    const now = data.now || new Date();
    const dateStr = now.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
    const monthYear = now.toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "Asia/Jakarta" }).toUpperCase();
    const timeStr = now.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Jakarta" }).replace(".", ":");

    ctx.fillStyle = "#FBF3DF";
    ctx.fillRect(0, 0, W, H);
    halftone(ctx, 70, 210, 250, 900, "rgba(190,140,90,0.30)");
    halftone(ctx, 1620, 210, 220, 900, "rgba(190,140,90,0.30)");
    halftone(ctx, 70, 1140, 1780, 55, "rgba(190,140,90,0.25)");

    ctx.save();
    rr(ctx, 52, 42, W - 104, H - 84, 42);
    ctx.clip();
    ctx.fillStyle = "#FBF3DF";
    ctx.fillRect(52, 42, W - 104, H - 84);
    halftone(ctx, 70, 210, 250, 900, "rgba(190,140,90,0.28)");
    halftone(ctx, 1620, 210, 220, 900, "rgba(190,140,90,0.28)");

    const grad = ctx.createLinearGradient(52, 42, 1450, 170);
    grad.addColorStop(0, "#243B8F");
    grad.addColorStop(0.65, "#4B4FA3");
    grad.addColorStop(1, "#6C5BB5");
    ctx.beginPath();
    ctx.moveTo(52, 42);
    ctx.lineTo(1480, 42);
    ctx.lineTo(1395, 168);
    ctx.lineTo(52, 168);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    halftone(ctx, 1050, 55, 360, 100, "rgba(255,255,255,0.16)");
    ctx.restore();

    ctx.lineWidth = 7;
    ctx.strokeStyle = "#111111";
    rr(ctx, 52, 42, W - 104, H - 84, 42);
    ctx.stroke();

    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    const banner = welcome ? "WELCOME • MEMBER BARU • VERSI 2.0 TERBARU!" : "CANVAS • PROFIL AKUN • VERSI 2.0 TERBARU!";
    fit(ctx, banner, 1280, 66);
    ctx.lineWidth = 11;
    ctx.strokeStyle = "#111111";
    ctx.strokeText(banner, 105, 108);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(banner, 105, 108);
    star(ctx, 112, 198, 27, "#FFD60A");
    star(ctx, 158, 220, 15, "#FFD60A");
    star(ctx, 1355, 82, 18, "#FFD60A");

    burst(ctx, 1645, 105, 215, 52, 14, "#FFFFFF");
    ctx.fillStyle = "#FF8FAB";
    ctx.beginPath();
    ctx.moveTo(1515, 140);
    ctx.lineTo(1775, 140);
    ctx.lineTo(1740, 160);
    ctx.lineTo(1550, 160);
    ctx.closePath();
    ctx.fill();
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    fit(ctx, welcome ? "SELAMAT DATANG!" : `UPDATE • ${monthYear}`, 360, 34);
    ctx.fillText(welcome ? "SELAMAT DATANG!" : `UPDATE • ${monthYear}`, 1645, 105);

    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(930, 195);
    ctx.lineTo(930, 1145);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(52, 1145);
    ctx.lineTo(W - 52, 1145);
    ctx.stroke();

    const ax = 355;
    const ay = 345;
    const ar = 145;
    for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        const len = i % 2 === 0 ? 62 : 34;
        ctx.beginPath();
        ctx.moveTo(ax + Math.cos(a) * (ar + 10), ay + Math.sin(a) * (ar + 10));
        ctx.lineTo(ax + Math.cos(a) * (ar + 10 + len), ay + Math.sin(a) * (ar + 10 + len));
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
        ctx.font = 'bold 145px "DejaVu Sans", sans-serif';
        ctx.textAlign = "center";
        ctx.fillText((name.match(/[A-Za-z0-9]/)?.[0] || "R").toUpperCase(), ax, ay + 8);
    }
    ctx.beginPath();
    ctx.arc(ax, ay, ar, 0, Math.PI * 2);
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    star(ctx, 585, 285, 18, "#FFFFFF");
    star(ctx, 625, 335, 12, "#FFD60A");

    ctx.textAlign = "left";
    fit(ctx, name, 760, 92);
    ctx.lineWidth = 14;
    ctx.strokeStyle = "#111111";
    ctx.strokeText(name, 205, 552);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(name, 205, 552);
    star(ctx, 845, 515, 20, "#FFFFFF");
    star(ctx, 880, 558, 13, "#FFD60A");

    ctx.font = 'bold 44px "DejaVu Sans", sans-serif';
    ctx.fillStyle = "#111111";
    const handle = "@" + number;
    fit(ctx, handle, 620, 44);
    ctx.fillText(handle, 210, 618);
    const hw = ctx.measureText(handle).width;
    checkBadge(ctx, 210 + hw + 42, 616, 27);

    const pillText = `${role} • Akun Aktif`;
    fit(ctx, pillText, 430, 38);
    const pillW = Math.min(520, ctx.measureText(pillText).width + 64);
    ctx.fillStyle = "#A8D8EA";
    rr(ctx, 210, 652, pillW, 62, 14);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.fillText(pillText, 210 + pillW / 2, 685);

    ctx.fillStyle = "#DFF5D2";
    rr(ctx, 225 + pillW, 652, 230, 62, 14);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 36px "DejaVu Sans", sans-serif';
    ctx.fillText("VERIFIED ✓", 225 + pillW + 115, 685);
    ctx.textAlign = "left";

    burst(ctx, 285, 752, 92, 40, 12, "#FF9F1C");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 46px "DejaVu Sans", sans-serif';
    ctx.fillText(welcome ? "HAI!" : "BIO!", 285, 754);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.font = '38px "DejaVu Sans", sans-serif';
    const bioText = welcome ? `Selamat datang di ${groupName}! Kenalan dulu ya.` : about;
    wrap(ctx, bioText, 690, 2).forEach((line, i) => ctx.fillText(line, 215, 805 + i * 42));

    burst(ctx, 375, 902, 220, 44, 14, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 48px "DejaVu Sans", sans-serif';
    ctx.fillText(welcome ? "DETAIL MEMBER" : "DETAIL AKUN", 375, 904);
    ctx.textAlign = "left";

    const rows = welcome ? [
        ["group", `Grup: ${groupName}`],
        ["calendar", memberCount ? `Member ke-${memberCount}` : "Member baru"],
        ["wa", `WhatsApp: ${fmtNumber(number)}`],
        ["wa", "Status WA: Aktif"]
    ] : [
        ["star", `Role: ${role}`],
        ["mail", `Nomor: ${fmtNumber(number)}`],
        ["wa", `WhatsApp: ${fmtNumber(number)}`],
        ["wa", `Status WA: ${about.length > 30 ? about.slice(0, 30) + "…" : about}`]
    ];
    rows.forEach(([icon, text], i) => {
        const yy = 960 + i * 36;
        detailIcon(ctx, icon, 240, yy);
        ctx.fillStyle = "#111111";
        fit(ctx, text, 620, 34, "normal");
        ctx.fillText(text, 290, yy);
    });

    ribbon(ctx, 150, 1098, 650, 42, "#FFC2D4");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    fit(ctx, welcome ? "★ ReyCodeBot • Welcome Canvas" : "★ ReyCodeBot • Profil Akun", 580, 32);
    ctx.fillText(welcome ? "★ ReyCodeBot • Welcome Canvas" : "★ ReyCodeBot • Profil Akun", 475, 1124);
    ctx.textAlign = "left";

    rr(ctx, 975, 195, 850, 945, 30);
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#111111";
    ctx.stroke();

    burst(ctx, 1400, 268, 365, 60, 16, "#7ED957");
    ctx.textAlign = "center";
    const infoTitle = welcome ? "INFORMASI GRUP" : "INFORMASI WHATSAPP";
    fit(ctx, infoTitle, 620, 56);
    ctx.lineWidth = 9;
    ctx.strokeStyle = "#111111";
    ctx.strokeText(infoTitle, 1375, 270);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(infoTitle, 1375, 270);
    waIcon(ctx, 1725, 268, 38);

    ctx.fillStyle = "#DFF5D2";
    ctx.fillRect(1015, 350, 770, 300);
    halftone(ctx, 1015, 350, 770, 300, "rgba(90,160,90,0.16)");
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.strokeRect(1015, 350, 770, 300);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    fit(ctx, welcome ? "STATUS & AKTIVITAS GRUP" : "STATUS & AKTIVITAS WA", 660, 46);
    ctx.fillText(welcome ? "STATUS & AKTIVITAS GRUP" : "STATUS & AKTIVITAS WA", 1085, 395);

    ctx.beginPath();
    ctx.arc(1065, 460, 19, 0, Math.PI * 2);
    ctx.fillStyle = "#3ECF4E";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = '38px "DejaVu Sans", sans-serif';
    ctx.fillText("Status: Aktif", 1100, 462);
    checkBadge(ctx, 1405, 460, 24);
    ctx.fillStyle = "#111111";
    fit(ctx, welcome ? (memberCount ? `Member ke-${memberCount}` : "Member Baru") : `Role: ${role}`, 300, 38, "normal");
    ctx.fillText(welcome ? (memberCount ? `Member ke-${memberCount}` : "Member Baru") : `Role: ${role}`, 1445, 462);

    ctx.fillStyle = "#FFC93C";
    rr(ctx, 1045, 505, 40, 36, 7);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(1065, 505, 15, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.font = '38px "DejaVu Sans", sans-serif';
    ctx.fillText(welcome ? "Masuk Grup:" : "Terakhir Terlihat:", 1100, 515);
    fit(ctx, `Hari ini, ${dateStr} • ${timeStr} WIB`, 650, 38, "normal");
    ctx.fillText(`Hari ini, ${dateStr} • ${timeStr} WIB`, 1100, 558);

    ctx.fillStyle = "#FFFFFF";
    rr(ctx, 1042, 590, 46, 34, 14);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.font = 'bold 34px "DejaVu Sans", sans-serif';
    ctx.fillText("…", 1065, 602);
    ctx.textAlign = "left";
    ctx.font = '38px "DejaVu Sans", sans-serif';
    const tentang = welcome ? `Grup: ${groupName}` : `Tentang: ${about}`;
    wrap(ctx, tentang, 650, 1).forEach((line) => ctx.fillText(line, 1100, 610));

    burst(ctx, 1400, 705, 275, 42, 12, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 44px "DejaVu Sans", sans-serif';
    ctx.fillText("KONTAK WHATSAPP", 1400, 707);

    ribbon(ctx, 1000, 758, 800, 105, "#A9E5A0");
    halftone(ctx, 1025, 768, 750, 85, "rgba(90,160,90,0.18)");
    waIcon(ctx, 1085, 810, 42);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    fit(ctx, "Chat via WhatsApp", 560, 50);
    ctx.fillText("Chat via WhatsApp", 1150, 795);
    fit(ctx, `wa.me/${number} • Respon cepat!`, 560, 32, "normal");
    ctx.fillText(`wa.me/${number} • Respon cepat!`, 1150, 838);

    burst(ctx, 1400, 918, 235, 42, 12, "#FFFFFF");
    ctx.textAlign = "center";
    ctx.fillStyle = "#111111";
    ctx.font = 'bold 44px "DejaVu Sans", sans-serif';
    ctx.fillText(welcome ? "PENGATURAN GRUP" : "PENGATURAN WA", 1400, 920);
    ctx.textAlign = "left";
    ctx.fillStyle = "#111111";
    ctx.font = '38px "DejaVu Sans", sans-serif';
    ctx.fillText("⚙", 1045, 978);
    ctx.fillText(welcome ? "Welcome Canvas: Aktif" : "Notifikasi: Aktif", 1100, 978);
    ctx.fillStyle = "#FFC93C";
    ctx.beginPath();
    ctx.arc(1065, 1012, 19, Math.PI, 0);
    ctx.lineTo(1084, 1032);
    ctx.lineTo(1046, 1032);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.fillStyle = "#111111";
    fit(ctx, welcome && memberCount ? `Total Member: ${memberCount}` : `Nomor: ${fmtNumber(number)}`, 620, 38, "normal");
    ctx.fillText(welcome && memberCount ? `Total Member: ${memberCount}` : `Nomor: ${fmtNumber(number)}`, 1100, 1022);

    ctx.fillStyle = "#111111";
    rr(ctx, 1135, 1062, 470, 68, 20);
    ctx.fill();
    const btnGrad = ctx.createLinearGradient(1125, 1054, 1595, 1122);
    btnGrad.addColorStop(0, "#5B9BD5");
    btnGrad.addColorStop(1, "#6C5BB5");
    ctx.fillStyle = btnGrad;
    rr(ctx, 1125, 1054, 470, 68, 20);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "#111111";
    ctx.stroke();
    ctx.textAlign = "center";
    fit(ctx, welcome ? "Baca Aturan Grup!" : "Edit Profil!", 420, 50);
    ctx.lineWidth = 8;
    ctx.strokeStyle = "#111111";
    ctx.strokeText(welcome ? "Baca Aturan Grup!" : "Edit Profil!", 1360, 1090);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(welcome ? "Baca Aturan Grup!" : "Edit Profil!", 1360, 1090);

    ctx.save();
    ctx.translate(1708, 1095);
    ctx.rotate(-0.06);
    ctx.fillStyle = "#FFFFFF";
    rr(ctx, -95, -42, 190, 84, 10);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#E63946";
    ctx.stroke();
    ctx.fillStyle = "#E63946";
    ctx.font = 'bold 28px "DejaVu Sans", sans-serif';
    ctx.fillText("UPDATED:", 0, -14);
    fit(ctx, `${dateStr.toUpperCase()} • V.2.0`, 182, 25);
    ctx.fillText(`${dateStr.toUpperCase()} • V.2.0`, 0, 20);
    ctx.restore();

    ctx.fillStyle = "#111111";
    ctx.font = '32px "DejaVu Sans", sans-serif';
    ctx.textAlign = "center";
    ctx.fillText(welcome ? "Catatan: Canvas welcome member baru • ReyCodeBot" : "Catatan: Canvas profil akun WhatsApp kamu • ReyCodeBot", W / 2, 1192);

    return canvas.toBuffer("image/png");
}

async function createMeCanvas(data = {}) {
    return createProfileCanvas({ ...data, mode: "me" });
}

module.exports = { createMeCanvas, createProfileCanvas, cleanText };
