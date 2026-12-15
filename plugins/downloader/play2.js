const crypto = require("crypto");
const axios = require("axios");
const { spawn } = require("child_process");

const API = "https://apiii-xrina.my.id/download/play-spotify";
const cooldowns = new Map();

function esc(s) {
    return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function parseDuration(v) {
    if (typeof v === "number" && v > 0) return v;
    const p = String(v || "").split(":").map(Number);
    if (p.length && p.every(n => Number.isFinite(n))) return p.reduce((a, n) => a * 60 + n, 0);
    return 240;
}

async function fetchBuffer(url, timeout) {
    const res = await axios.get(url, {
        responseType: "arraybuffer",
        timeout: timeout || 60000,
        maxContentLength: 40 * 1024 * 1024,
        headers: { "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36" }
    });
    return Buffer.from(res.data);
}

function transcodeOpus(mp3, duration) {
    const targetBytes = 150 * 1024;
    let kbps = Math.floor(targetBytes * 8 / Math.max(duration, 30) / 1000);
    kbps = Math.max(4, Math.min(16, kbps));
    const rate = kbps <= 6 ? "16000" : "24000";
    const app = kbps <= 6 ? "voip" : "audio";
    return new Promise((resolve, reject) => {
        const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vn", "-ac", "1", "-ar", rate, "-c:a", "libopus", "-b:a", kbps + "k", "-vbr", "on", "-application", app, "-frame_duration", "60", "-f", "ogg", "pipe:1"]);
        const chunks = [];
        let err = "";
        const timer = setTimeout(() => { ff.kill("SIGKILL"); reject(new Error("ffmpeg timeout")); }, 120000);
        ff.stdout.on("data", c => chunks.push(c));
        ff.stderr.on("data", c => { err += c; });
        ff.on("error", e => { clearTimeout(timer); reject(e); });
        ff.on("close", code => {
            clearTimeout(timer);
            const buf = Buffer.concat(chunks);
            if (code !== 0 || !buf.length) return reject(new Error("ffmpeg gagal: " + err.slice(0, 200)));
            resolve(buf);
        });
        ff.stdin.on("error", () => {});
        ff.stdin.end(mp3);
    });
}

function shrinkCover(cover) {
    if (!cover) return Promise.resolve(null);
    return new Promise(resolve => {
        const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-vf", "scale=160:160", "-q:v", "6", "-f", "mjpeg", "pipe:1"]);
        const chunks = [];
        const timer = setTimeout(() => { ff.kill("SIGKILL"); resolve(null); }, 30000);
        ff.stdout.on("data", c => chunks.push(c));
        ff.on("error", () => { clearTimeout(timer); resolve(null); });
        ff.on("close", code => {
            clearTimeout(timer);
            const buf = Buffer.concat(chunks);
            resolve(code === 0 && buf.length ? buf : null);
        });
        ff.stdin.on("error", () => {});
        ff.stdin.end(cover);
    });
}

function buildHtml(song, coverData, audioB64) {
    return `<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
body{margin:0;background:transparent;font-family:Arial,sans-serif;color:#fff;touch-action:manipulation}
.wrap{max-width:380px;margin:auto;padding:10px}
.box{position:relative;overflow:hidden;background:linear-gradient(165deg,#14532d,#052e16 55%,#02120a);border:1px solid rgba(74,222,128,.45);border-radius:24px;padding:20px 18px 16px;text-align:center;box-shadow:0 14px 40px rgba(0,0,0,.45)}
.box:before{content:"";position:absolute;inset:-40%;background:radial-gradient(circle at 50% 0,rgba(34,197,94,.35),transparent 55%);pointer-events:none}
.badge{position:relative;display:inline-block;font-size:10px;letter-spacing:2px;font-weight:bold;color:#052e16;background:#4ade80;border-radius:99px;padding:4px 10px}
.disc{position:relative;width:190px;height:190px;margin:16px auto 6px;border-radius:50%;padding:10px;background:repeating-radial-gradient(circle,#111 0 2px,#1c1c1c 2px 4px);box-shadow:0 16px 36px rgba(0,0,0,.55),inset 0 0 0 2px rgba(255,255,255,.08)}
.disc img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block;background:#166534}
.disc.spin{animation:spin 7s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.hole{position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px;border-radius:50%;background:#052e16;border:3px solid #4ade80}
.eq{position:relative;height:22px;display:flex;gap:4px;align-items:flex-end;justify-content:center;margin:8px 0 2px}
.eq i{width:5px;height:6px;border-radius:3px;background:#4ade80;transition:height .15s}
.eq.on i{animation:eq .7s ease-in-out infinite alternate}
.eq i:nth-child(2){animation-delay:.12s}.eq i:nth-child(3){animation-delay:.24s}.eq i:nth-child(4){animation-delay:.06s}.eq i:nth-child(5){animation-delay:.3s}.eq i:nth-child(6){animation-delay:.18s}.eq i:nth-child(7){animation-delay:.36s}
@keyframes eq{from{height:5px}to{height:21px}}
.title{position:relative;font-size:22px;font-weight:bold;line-height:1.2;margin-top:6px}
.artist{position:relative;font-size:13px;color:rgba(255,255,255,.78);margin-top:4px}
.album{position:relative;font-size:11px;color:rgba(255,255,255,.5);margin-top:2px}
.bar{position:relative;height:10px;background:rgba(255,255,255,.16);border-radius:99px;margin:18px 0 7px;cursor:pointer}
#fill{height:100%;width:0%;background:linear-gradient(90deg,#22c55e,#a3e635);border-radius:99px;position:relative}
#fill:after{content:"";position:absolute;right:-6px;top:50%;width:14px;height:14px;margin-top:-7px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.4)}
.times{position:relative;display:flex;justify-content:space-between;font-size:11px;color:rgba(255,255,255,.65)}
.controls{position:relative;display:flex;align-items:center;justify-content:center;gap:18px;margin-top:14px}
.small{width:48px;height:48px;border:1px solid rgba(255,255,255,.22);border-radius:50%;background:rgba(255,255,255,.1);color:#fff;font-size:19px;cursor:pointer}
.small:active{transform:scale(.92)}
#play{width:78px;height:78px;border:0;border-radius:50%;background:#22c55e;color:#fff;font-size:32px;cursor:pointer;box-shadow:0 12px 30px rgba(34,197,94,.45)}
#play:active{transform:scale(.93)}
#play:disabled{opacity:.55}
#st{position:relative;font-size:12px;color:rgba(255,255,255,.7);margin-top:12px;min-height:16px}
.hint{position:relative;font-size:11px;color:rgba(255,255,255,.45);margin-top:6px}
.hint b{color:#86efac}
</style>
<body><div class="wrap"><div class="box">
<div class="badge">SPOTIFY • REYCODE</div>
<div class="disc" id="disc">${coverData ? `<img src="${coverData}" alt="">` : `<img alt="">`}<div class="hole"></div></div>
<div class="eq" id="eq"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>
<div class="title">${esc(song.title)}</div>
<div class="artist">${esc(song.artist)}</div>
<div class="album">${esc(song.album && song.album !== "-" ? song.album : "Spotify Player")}</div>
<div class="bar" id="bar"><div id="fill"></div></div>
<div class="times"><span id="cur">0:00</span><span id="dur">0:00</span></div>
<div class="controls">
<button class="small" id="back">⏮</button>
<button id="play">▶</button>
<button class="small" id="fwd">⏭</button>
</div>
<div id="st">Tekan play buat dengar lagu 🎧</div>
<div class="hint">Lagu lain: ketik <b>play2 judul lagu</b></div>
</div></div>
<script>
var B64="${audioB64}";
var ctx=null,buf=null,src=null,playing=false,startedAt=0,offset=0,timer=null,decoding=false;
var playBtn=document.getElementById('play'),st=document.getElementById('st'),disc=document.getElementById('disc'),eq=document.getElementById('eq');
var fill=document.getElementById('fill'),cur=document.getElementById('cur'),dur=document.getElementById('dur'),bar=document.getElementById('bar');
function fmt(s){if(!isFinite(s)||s<0)s=0;var m=Math.floor(s/60),x=Math.floor(s%60);return m+':'+(x<10?'0':'')+x;}
function pos(){return playing?Math.min(offset+(ctx.currentTime-startedAt),buf?buf.duration:0):offset;}
function render(){var d=buf?buf.duration:0,p=pos();cur.textContent=fmt(p);dur.textContent=fmt(d);fill.style.width=(d?p/d*100:0)+'%';}
function setUI(){playBtn.textContent=playing?'⏸':'▶';disc.className='disc'+(playing?' spin':'');eq.className='eq'+(playing?' on':'');}
function stopSrc(){if(src){try{src.onended=null;src.stop();}catch(e){}src=null;}}
function startAt(p){
  stopSrc();
  src=ctx.createBufferSource();src.buffer=buf;src.connect(ctx.destination);
  src.onended=function(){if(playing&&pos()>=buf.duration-0.15){playing=false;offset=0;clearInterval(timer);setUI();render();st.textContent='✅ Lagu selesai, tekan play buat ulang';}};
  offset=Math.max(0,Math.min(p,buf.duration-0.1));startedAt=ctx.currentTime;
  src.start(0,offset);playing=true;setUI();render();
  clearInterval(timer);timer=setInterval(render,250);
}
function pause(){offset=pos();playing=false;stopSrc();clearInterval(timer);setUI();render();st.textContent='⏸ Dijeda, tekan play buat lanjut';}
function decode(){
  decoding=true;playBtn.disabled=true;st.textContent='⏳ Menyiapkan lagu...';
  var AC=window.AudioContext||window.webkitAudioContext;
  ctx=new AC();
  var bin=atob(B64),bytes=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  return ctx.decodeAudioData(bytes.buffer).then(function(b){
    buf=b;decoding=false;playBtn.disabled=false;render();
  });
}
playBtn.onclick=function(){
  if(decoding)return;
  if(playing){pause();return;}
  var go=function(){
    if(ctx.state==='suspended')ctx.resume();
    st.textContent='▶ Lagi diputar...';startAt(offset>=buf.duration-0.2?0:offset);
  };
  if(buf){go();return;}
  decode().then(go).catch(function(){decoding=false;playBtn.disabled=false;st.textContent='☹️ Lagu gagal disiapkan, ketik play2 lagi ya';});
};
function seek(p){if(!buf)return;offset=Math.max(0,Math.min(p,buf.duration-0.1));if(playing)startAt(offset);else render();}
document.getElementById('back').onclick=function(){seek(pos()-10);};
document.getElementById('fwd').onclick=function(){seek(pos()+10);};
bar.onclick=function(e){if(!buf)return;var r=bar.getBoundingClientRect();seek((e.clientX-r.left)/r.width*buf.duration);};
render();
</script></body>`;
}

module.exports = {
    name: "Play Spotify",
    command: ["play2", "spotify", "spplay"],
    category: "Downloader",

    async run(sock, m, { text, prefix, command }) {
        const query = String(text || "").trim();
        if (!query) return m.reply(`🎧 Contoh: *${prefix + command} clbk*`);

        const key = m.sender || m.chat;
        const now = Date.now();
        if (now - (cooldowns.get(key) || 0) < 5000) return m.reply("⏳ Tunggu sebentar ya, baru aja dipakai.");
        cooldowns.set(key, now);

        try {
            await m.react("⏳");
            const res = await axios.get(API, { params: { query }, timeout: 30000 });
            const json = res.data;
            const search = (json && json.data && json.data.search) || {};
            const result = (json && json.data && json.data.result) || {};
            if (!json || !json.status || !result.download) throw new Error((json && json.message) || "Lagu tidak ditemukan");

            const song = {
                title: result.title || search.title || query,
                artist: result.artist || search.artist || "Unknown Artist",
                album: result.album || search.album || "-"
            };
            const duration = parseDuration(result.duration || search.duration);
            const coverUrl = result.cover || search.cover || "";

            const [mp3, cover] = await Promise.all([
                fetchBuffer(result.download, 90000),
                coverUrl ? fetchBuffer(coverUrl, 30000).catch(() => null) : Promise.resolve(null)
            ]);
            const opus = await transcodeOpus(mp3, duration);
            const smallCover = await shrinkCover(cover);
            const coverData = smallCover && smallCover.length < 30 * 1024 ? "data:image/jpeg;base64," + smallCover.toString("base64") : "";
            const html = buildHtml(song, coverData, opus.toString("base64"));
            console.log("[PLAY2] html bytes:", html.length, "opus bytes:", opus.length);
            if (html.length > 300 * 1024) throw new Error("Lagu terlalu panjang buat player HTML, coba lagu lain ya");

            const responseId = crypto.randomUUID();
            await sock.relayMessage(m.chat, {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                    botMetadata: { messageDisclaimerText: "", botResponseId: responseId }
                },
                botForwardedMessage: {
                    message: {
                        richResponseMessage: {
                            messageType: 1,
                            submessages: [{ messageType: 2, messageText: `🎧 ${song.title} - ${song.artist}` }],
                            unifiedResponse: {
                                data: Buffer.from(JSON.stringify({
                                    __typename: "GenAIUnifiedResponse",
                                    response_id: crypto.randomUUID(),
                                    sections: [{
                                        __typename: "GenAIUnifiedResponseSection",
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
            await m.react("✅");
        } catch (e) {
            await m.react("❌").catch(() => {});
            return m.reply("☹️ Gagal bikin player: " + (e.message || e));
        }
    }
};
