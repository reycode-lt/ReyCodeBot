const axios = require("axios");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const HISTORY_FILE = path.join(__dirname, "../../database/emas-history.json");

function rupiah(n) {
    return "Rp" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function bacaHistory() {
    try {
        const data = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

function simpanHistory(history) {
    try {
        fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
        fs.writeFileSync(HISTORY_FILE, JSON.stringify(history.slice(-200)));
    } catch {}
}

function buildHtml(data) {
    const points = JSON.stringify(data.points);
    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}
html,body{margin:0;padding:0;background:#fff3cf;min-height:100vh;font-family:Arial,sans-serif;color:#111}
.wrap{padding:16px}
.card{background:#fffdf4;border:3px solid #111;border-radius:20px;padding:16px;box-shadow:6px 6px 0 #111}
.badge{display:inline-block;background:#ffd23f;border:2px solid #111;border-radius:999px;padding:4px 10px;font-weight:700;font-size:12px;margin-right:6px}
.badge.pink{background:#ffb3d9}
.badge.green{background:#7cfc9a}
.badge.red{background:#ff9a9a}
h1{margin:10px 0 2px;font-size:24px}
p{margin:4px 0;color:#444;font-size:13px}
.big{font-size:32px;font-weight:900;margin:10px 0 2px}
canvas{width:100%;height:84px;display:block;background:#111;border:3px solid #111;border-radius:14px;margin-top:10px}
.row{display:flex;justify-content:space-between;padding:8px 0;border-bottom:2px dashed #ddd;font-size:14px}
small{color:#666}
</style></head><body><div class="wrap"><div class="card">
<span class="badge">HARGA EMAS</span><span class="badge ${data.trenClass}">${data.trenText}</span>
<h1>Emas Hari Ini</h1>
<p>${data.tanggal}</p>
<div class="big">${data.perGramText}</div>
<small>per gram</small>
<canvas id="graph" width="560" height="84"></canvas>
<div class="row"><span>0,5 gram</span><b>${data.setengahText}</b></div>
<div class="row"><span>5 gram</span><b>${data.limaText}</b></div>
<div class="row"><span>10 gram</span><b>${data.sepuluhText}</b></div>
<div class="row"><span>1 troy oz</span><b>${data.xauText}</b></div>
<div class="row" style="border-bottom:0"><span>USD/IDR</span><b>${data.usdIdrText}</b></div>
<small>Harga spot dunia, harga beli/jual di aplikasi bisa beda karena spread.</small>
</div></div>
<script>
const canvas=document.getElementById('graph');
const ctx=canvas.getContext('2d');
const raw=${points};
const min=Math.min.apply(null,raw);
const max=Math.max.apply(null,raw);
const range=(max-min)||1;
const points=raw.map(function(v){return 8+((v-min)/range)*(canvas.height-16)});
let progress=0;
function drawGraph(){
ctx.clearRect(0,0,canvas.width,canvas.height);
ctx.strokeStyle='rgba(255,255,255,.16)';ctx.lineWidth=1;
for(let y=21;y<canvas.height;y+=21){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(canvas.width,y);ctx.stroke()}
const shown=Math.max(2,Math.floor(points.length*progress));
ctx.strokeStyle='${data.trenColor}';ctx.lineWidth=4;ctx.lineJoin='round';ctx.beginPath();
for(let i=0;i<shown;i++){const x=i*(canvas.width/(points.length-1));const y=canvas.height-points[i];if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)}
ctx.stroke();
const lastIndex=shown-1;
const lastX=lastIndex*(canvas.width/(points.length-1));
const lastY=canvas.height-points[lastIndex];
ctx.fillStyle='#ffd23f';ctx.beginPath();ctx.arc(lastX,lastY,6,0,Math.PI*2);ctx.fill();
if(progress<1){progress+=0.04;requestAnimationFrame(drawGraph)}
}
drawGraph();
</script></body></html>`;
}

module.exports = {
    name: "Harga Emas",
    command: ["emas", "hargaemas", "gold"],
    category: "Info",
    description: "Cek harga emas hari ini per gram + grafik naik turun",

    async run(sock, m) {
        try {
            await m.react("🪙");
            const [goldRes, fxRes] = await Promise.all([
                axios.get("https://api.gold-api.com/price/XAU", { timeout: 15000 }),
                axios.get("https://api.frankfurter.dev/v1/latest?base=USD&symbols=IDR", { timeout: 15000 })
            ]);
            const xauUsd = Number(goldRes.data.price);
            const usdIdr = Number(fxRes.data.rates.IDR);
            if (!xauUsd || !usdIdr) throw new Error("data harga kosong");
            const perGram = (xauUsd / 31.1034768) * usdIdr;

            const history = bacaHistory();
            const sekarang = Date.now();
            const terakhir = history[history.length - 1];
            if (!terakhir || sekarang - terakhir.t > 60 * 60 * 1000) {
                history.push({ t: sekarang, harga: Math.round(perGram) });
                simpanHistory(history);
            }

            const tanggal = new Date().toLocaleDateString("id-ID", {
                timeZone: "Asia/Jakarta",
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric"
            });

            let trenText = "Grafik mulai dicatat";
            let trenClass = "pink";
            let trenColor = "#ffd23f";
            if (history.length >= 2) {
                const awal = history[0].harga;
                const selisih = perGram - awal;
                const persen = (selisih / awal) * 100;
                const tanda = selisih > 0 ? "+" : "";
                trenText = `${selisih > 0 ? "Naik" : selisih < 0 ? "Turun" : "Tetap"} ${tanda}${persen.toFixed(2)}%`;
                trenClass = selisih > 0 ? "green" : selisih < 0 ? "red" : "pink";
                trenColor = selisih > 0 ? "#7cfc9a" : selisih < 0 ? "#ff9a9a" : "#ffd23f";
            }

            const points = history.length >= 2
                ? history.slice(-24).map((h) => h.harga)
                : [perGram * 0.998, perGram * 0.999, perGram * 0.9985, perGram, perGram * 1.0005, perGram];

            const html = buildHtml({
                tanggal,
                trenText,
                trenClass,
                trenColor,
                points,
                perGramText: rupiah(perGram),
                setengahText: rupiah(perGram * 0.5),
                limaText: rupiah(perGram * 5),
                sepuluhText: rupiah(perGram * 10),
                xauText: "$" + xauUsd.toLocaleString("en-US"),
                usdIdrText: rupiah(usdIdr)
            });

            const fallback = `HARGA EMAS\n${tanggal}\nPer gram: ${rupiah(perGram)}\nTren: ${trenText}\n0,5 gram: ${rupiah(perGram * 0.5)}\n5 gram: ${rupiah(perGram * 5)}\n10 gram: ${rupiah(perGram * 10)}\n1 troy oz: $${xauUsd.toLocaleString("en-US")}\nUSD/IDR: ${rupiah(usdIdr)}`;

            try {
                await sock.relayMessage(m.chat, {
                    messageContextInfo: {
                        deviceListMetadata: {},
                        deviceListMetadataVersion: 2,
                        botMetadata: {
                            messageDisclaimerText: "",
                            botResponseId: crypto.randomUUID()
                        }
                    },
                    botForwardedMessage: {
                        message: {
                            richResponseMessage: {
                                messageType: 1,
                                submessages: [{ messageType: 2, messageText: "Harga Emas" }],
                                unifiedResponse: {
                                    data: Buffer.from(JSON.stringify({
                                        response_id: crypto.randomUUID(),
                                        sections: [{
                                            view_model: {
                                                primitive: {
                                                    __typename: "GenAIaeacdsnwHtmlPrimitive",
                                                    payload: html,
                                                    trusted_sources: []
                                                },
                                                __typename: "GenAISingleLayoutViewModel"
                                            }
                                        }]
                                    })).toString("base64")
                                },
                                contextInfo: {
                                    forwardingScore: 1,
                                    isForwarded: true,
                                    forwardedAiBotMessageInfo: { botJid: "0@bot" },
                                    forwardOrigin: 4
                                }
                            }
                        }
                    }
                }, {});
            } catch (err) {
                console.error("[EMAS RICH HTML ERROR]", err?.message || err);
                await sock.sendMessage(m.chat, { text: fallback }, { quoted: m.raw });
            }
        } catch (err) {
            await m.reply(`❌ Gagal cek harga emas: ${err.message}`);
        }
    }
};
