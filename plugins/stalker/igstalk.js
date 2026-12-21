const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "Instagram Stalker",
    command: ["igstalk", "stalkig", "instagramstalk"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("instagram", sock, m, options);
    }
};
