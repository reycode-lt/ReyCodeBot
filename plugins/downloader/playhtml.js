const crypto = require("crypto");
const axios = require("axios");

const API = "https://apiii-xrina.my.id/download/play-spotify";
const cooldowns = new Map();


function buildHtml(song) {
    const data = JSON.stringify(song).replace(/</g, "\\u003c");
    return `<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent;user-select:none}
body{margin:0;background:transparent;font-family:Arial,sans-serif;color:#fff}
.wrap{max-width:380px;margin:auto;padding:12px}
.box{background:linear-gradient(160deg,rgba(29,185,84,.35),rgba(0,0,0,.3));border:1px solid rgba(29,185,84,.5);border-radius:20px;padding:18px;text-align:center;box-shadow:0 10px 36px rgba(0,0,0,.4)}
.cover{width:170px;height:170px;border-radius:18px;object-fit:cover;background:#14532d}
.title{font-size:20px;font-weight:bold;margin-top:12px}
.artist{font-size:13px;opacity:.8;margin-top:3px}
audio{width:100%;margin-top:16px}
.search{display:flex;gap:8px;margin-top:14px}
.search input{flex:1;min-width:0;border:1px solid rgba(255,255,255,.25);border-radius:12px;padding:11px;background:rgba(0,0,0,.3);color:#fff;outline:none}
.search button{border:0;border-radius:12px;padding:0 16px;background:#1db954;color:#fff;font-weight:bold}
#st{font-size:12px;opacity:.7;margin-top:10px}
</style>
<body><div class="wrap"><div class="box">
<img class="cover" id="cv" alt="">
<div class="title" id="tt"></div>
<div class="artist" id="ar"></div>
<audio id="au" controls preload="metadata"></audio>
<div class="search"><input id="q" placeholder="Cari lagu lain..."><button id="go">Cari</button></div>
<div id="st">Tekan play buat dengar lagu</div>
</div></div>
<script>
var API='${API}?query=',song=${data};
var au=document.getElementById('au'),st=document.getElementById('st');
function load(s,play){
  song=s;
  document.getElementById('tt').textContent=s.title;
  document.getElementById('ar').textContent=s.artist+(s.album&&s.album!=='-'?' • '+s.album:'');
  if(s.cover)document.getElementById('cv').src=s.cover;
  au.src=s.audio;
  st.textContent='Tekan play buat dengar lagu';
  if(play)au.play();
}
function search(){
  var q=document.getElementById('q').value.trim();
  if(!q)return;
  st.textContent='Nyari "'+q+'"...';
  fetch(API+encodeURIComponent(q)).then(function(r){return r.json()}).then(function(j){
    var s=(j.data&&j.data.search)||{},r=(j.data&&j.data.result)||{};
    if(!j.status||!r.download)throw 0;
    load({title:r.title||s.title||q,artist:r.artist||s.artist||'-',album:r.album||s.album||'-',cover:r.cover||s.cover||'',audio:r.download},true);
  }).catch(function(){st.textContent='Lagu tidak ditemukan, coba lagi ya';});
}
document.getElementById('go').onclick=search;
document.getElementById('q').onkeydown=function(e){if(e.key==='Enter')search()};
au.onerror=function(){st.textContent='Lagu gagal dimuat, cari lagi ya';};
load(song,false);
</script></body>`;
}

module.exports = {
    name: "Play HTML",
    command: ["playhtml", "play3", "htmlplay"],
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
                album: result.album || search.album || "-",
                cover: result.cover || search.cover || "",
                audio: result.download
            };

            await sock.relayMessage(m.chat, {
                messageContextInfo: {
                    deviceListMetadata: {},
                    deviceListMetadataVersion: 2,
                    botMetadata: { messageDisclaimerText: "", botResponseId: crypto.randomUUID() }
                },
                botForwardedMessage: {
                    message: {
                        richResponseMessage: {
                            messageType: 1,
                            submessages: [{ messageType: 2, messageText: `🎧 ${song.title} - ${song.artist}` }],
                            unifiedResponse: {
                                data: Buffer.from(JSON.stringify({
                                    response_id: crypto.randomUUID(),
                                    sections: [{
                                        view_model: {
                                            primitive: {
                                                __typename: "GenAIaeacdsnwHtmlPrimitive",
                                                payload: buildHtml(song),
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
        } catch (err) {
            console.error("[PLAYHTML ERROR]", err.message || err);
            await m.react("❌").catch(() => {});
            return m.reply("❌ Lagu tidak ditemukan / API lagi sibuk, coba lagi ya.");
        }
    }
};
