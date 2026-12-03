// Builds redesign-concepts.html: one self-contained page (React from cdnjs, everything else inline).
const fs = require("fs");
const path = require("path");
const esbuild = require("C:/Users/CollinFalkowski/Desktop/LCS_Forms-styles/frontend/node_modules/esbuild");

const here = __dirname;
const out = process.argv[2] || "C:/Users/CollinFalkowski/Desktop/LCS_Forms/redesign-concepts.html";
const pub = "C:/Users/CollinFalkowski/Desktop/LCS_Forms-styles/frontend/public";

const js = esbuild.buildSync({
  entryPoints: [path.join(here, "app.jsx")],
  bundle: true,
  write: false,
  format: "iife",
  target: "es2019",
  minify: true,
  jsxFactory: "React.createElement",
  jsxFragment: "React.Fragment",
  loader: { ".jsx": "jsx" },
  logLevel: "error",
}).outputFiles[0].text;

const css = fs.readFileSync(path.join(here, "styles.css"), "utf8");
const svg = (f) => "data:image/svg+xml;base64," + fs.readFileSync(path.join(pub, f)).toString("base64");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Lantern Forms Redesign</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@500;600;700&family=Source+Sans+3:wght@400;500;600;700&family=Lora:ital,wght@0,500;0,600;1,500&display=swap">
<style>
${css}
</style>
</head>
<body>
<div id="root"></div>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react/18.3.1/umd/react.production.min.js"></script>
<script src="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"></script>
<script>window.LCS_LOGO=${JSON.stringify(svg("lcs_logo_color.svg"))};window.LCS_LOGO_WHITE=${JSON.stringify(svg("lcs_logo_white.svg"))};</script>
<script>
${js.replace(/<\/script/gi, "<\\/script")}
</script>
</body>
</html>
`;
fs.writeFileSync(out, html);
console.log("wrote", out, Math.round(html.length / 1024) + " KB");
