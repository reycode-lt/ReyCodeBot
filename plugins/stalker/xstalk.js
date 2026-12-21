const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "X Stalker",
    command: ["xstalk", "stalkx", "twitterstalk"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("x", sock, m, options);
    }
};
