const fs = require("node:fs");
const path = require("node:path");
const { Resvg } = require("@resvg/resvg-js");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "public/icons/freedom-mark.svg"), "utf8");

function render(outputPath, size) {
  const png = new Resvg(source, { fitTo: { mode: "width", value: size } }).render().asPng();
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, png);
}

[192, 512].forEach((size) => render(path.join(root, "public/icons/freedom-mark-" + size + ".png"), size));
[
  ["mipmap-mdpi", 48],
  ["mipmap-hdpi", 72],
  ["mipmap-xhdpi", 96],
  ["mipmap-xxhdpi", 144],
  ["mipmap-xxxhdpi", 192],
].forEach(([folder, size]) => {
  const directory = path.join(root, "android/app/src/main/res", folder);
  render(path.join(directory, "ic_launcher.png"), size);
  render(path.join(directory, "ic_launcher_round.png"), size);
});
