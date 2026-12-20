const fs = require("fs");
const chalk = require("chalk");

global.owner = ["628xxxxxxxxxx"];
global.botName = "ISI_SENDIRI";
global.ownerName = "ISI_SENDIRI";
global.prefix = "ISI_SENDIRI"; // Multi Perfix ".","/"
global.pairingCode = "ISI_SENDIRI";
global.pairingDelayMs = 1;
global.domain = "ISI_SENDIRI";
global.apikey = "ISI_SENDIRI";
global.capikey = "ISI_SENDIRI";
global.loc = "ISI_SENDIRI";
global.nestid = "ISI_SENDIRI"; // Opsional: kosongkan agar otomatis mengambil semua Nest & Egg yang tersedia

//Apikey Meldapay
global.meldapayApiKey = "ISI_SENDIRI" //ganti apikey mu di meldapay.com
global.nokosApiKey = "ISI_SENDIRI" //apikey nokos meldapay

const file = require.resolve(__filename);
fs.watchFile(file, () => {
    fs.unwatchFile(file);
    console.log(chalk.greenBright(`[CONFIG UPDATED] ${__filename}`));
    delete require.cache[file];
    require(file);
});

global.reycodeApiKey = "ISI_SENDIRI"
global.reycodeApiInternalUrl = "ISI_SENDIRI"
global.warungPanelUrl = "ISI_SENDIRI"
global.warungBotSecret = "ISI_SENDIRI"

