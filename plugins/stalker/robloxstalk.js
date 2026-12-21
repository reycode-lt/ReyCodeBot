const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "Roblox Stalker",
    command: ["robloxstalk", "stalkroblox"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("roblox", sock, m, options);
    }
};
