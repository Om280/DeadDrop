// Deliberately not the real sharp (see package.json). transformers.js requires a truthy export at load
// time but only calls it for image inputs, which DeadDrop never sends; calling it fails loudly.
module.exports = function sharp() {
  throw new Error("Image processing (sharp) is not included in DeadDrop")
}
