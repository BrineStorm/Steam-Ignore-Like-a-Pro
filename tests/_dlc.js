// The list a list job stores with the DLC switch on (src/dlc.js inline): each
// game, then its DLCs from data/dlc.json as '<dlc>><game>', none the list names
// itself or an earlier game took.
const fs = require('fs');
const path = require('path');

const DLC = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'dlc.json'), 'utf8'));

function withDlcs(appids) {
    const list = appids.map(String);
    const listed = new Set(list);
    const out = [];
    for (const game of list) {
        out.push(game);
        for (const dlc of (DLC[game] || []).map(String)) {
            if (listed.has(dlc)) continue;
            listed.add(dlc);
            out.push(dlc + '>' + game);
        }
    }
    return out;
}

module.exports = { withDlcs };
