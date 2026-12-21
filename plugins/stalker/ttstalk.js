const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "TikTok Stalker",
    command: ["ttstalk", "tiktokstalk", "stalktt"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("tiktok", sock, m, options);
    }
};
