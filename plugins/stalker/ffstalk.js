const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "Free Fire Stalker",
    command: ["ffstalk", "stalkff", "freefirestalk"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("ff", sock, m, options);
    }
};
