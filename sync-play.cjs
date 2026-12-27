// Keep the QR entry a full, direct page. This uses only built-in Node.js modules.
const fs = require("node:fs");
const path = require("node:path");
const read = (name) => fs.readFileSync(path.join(__dirname, name));
const source = read("index.html").toString("utf8");
const files = new Map();
const image = /\bassets\/[a-zA-Z0-9_-]+\.jpg\b/g;
const direct = source.replace(image, (name) => {
  if (!files.has(name)) files.set(name, read(name));
  return "../" + name;
}).replace(/\bassets\/analytics(?:-config)?\.js\b/g, (name) => {
  if(!read(name).length)throw Error("Empty file: "+name);
  return "../" + name;
});
if (!files.size || source.includes("../assets/")) throw Error("Check asset paths in index.html");
if (process.argv[2] === "--check") {
  if (read("play/index.html").toString("utf8") !== direct) {
    throw Error("The QR page is out of sync. Run node sync-play.cjs");
  }
} else {
  fs.writeFileSync(path.join(__dirname, "play/index.html"), direct);
}
if (process.argv[2] === "--offline") {
  const html = source.replace(image, (name) => "data:image/jpeg;base64," + files.get(name).toString("base64"));
  process.stdout.write(html);
} else {
  console.log("QR page and home page match. Verified " + files.size + " images.");
}
