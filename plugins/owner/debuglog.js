module.exports = {
    name: "debuglog",
    command: ["debuglog"],
    category: "Owner",
    ownerOnly: true,
    async run(sock, m) {
        await m.reply("debuglog sudah dimatikan.");
    }
};


