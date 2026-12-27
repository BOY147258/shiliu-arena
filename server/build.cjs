// Emit the deployment module, without platform-specific project identifiers.
const fs=require("node:fs");
process.chdir(__dirname);
const keys=JSON.parse(fs.readFileSync("keys.json","utf8"));
if(keys.length!==1100||new Set(keys.map(x=>x[0])).size!==keys.length)throw Error("Check the question bank");
fs.mkdirSync("dist",{recursive:true});
fs.writeFileSync("dist/index.mjs",fs.readFileSync("room.mjs","utf8").replace("/* DECK_KEYS */[]",JSON.stringify(keys)));
