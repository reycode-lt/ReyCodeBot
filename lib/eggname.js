const EGG_DISPLAY_NAMES = {
    15: "ReyCodeDGTL • Golang",
    16: "ReyCodeDGTL • Node.js",
    17: "ReyCodeDGTL • Python"
};

const EGG_NAME_ALIASES = {
    "reycode golang": EGG_DISPLAY_NAMES[15],
    "reycodegolang": EGG_DISPLAY_NAMES[15],
    "reycode dgtl golang": EGG_DISPLAY_NAMES[15],
    "reycodedgtl golang": EGG_DISPLAY_NAMES[15],
    "reycode node.js": EGG_DISPLAY_NAMES[16],
    "reycodedgtl node.js": EGG_DISPLAY_NAMES[16],
    "reycode dgtl node.js": EGG_DISPLAY_NAMES[16],
    "reycode python": EGG_DISPLAY_NAMES[17],
    "reycodedgtl python": EGG_DISPLAY_NAMES[17],
    "reycode dgtl python": EGG_DISPLAY_NAMES[17]
};

function normalizeEggName(name) {
    return String(name || "")
        .replace(/[^\p{L}\p{N}.]+/gu, " ")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");
}

function eggDisplayName(eggId, eggName) {
    const byId = EGG_DISPLAY_NAMES[Number(eggId)];
    if (byId) return byId;
    const byName = EGG_NAME_ALIASES[normalizeEggName(eggName)];
    if (byName) return byName;
    return eggName || `Egg ${eggId}`;
}

module.exports = { eggDisplayName, EGG_DISPLAY_NAMES };
