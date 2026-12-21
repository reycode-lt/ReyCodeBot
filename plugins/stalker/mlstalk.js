const { runStalker } = require("../../lib/stalkerapi");

module.exports = {
    name: "Mobile Legends Stalker",
    command: ["mlstalk", "stalkml", "mobilelegendsstalk"],
    category: "Stalker",

    async run(sock, m, options) {
        return runStalker("ml", sock, m, options);
    }
};
