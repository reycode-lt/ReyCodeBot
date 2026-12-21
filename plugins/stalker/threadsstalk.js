const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "Threads Stalker",
    command: ["threadsstalk", "stalkthreads"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("threads", sock, m, options);
    }
};
