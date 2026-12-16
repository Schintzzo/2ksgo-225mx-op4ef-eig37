// Mini-script à coller dans Scriptable (iPhone). Il télécharge la dernière version du widget
// depuis le dépôt : le widget se met donc à jour tout seul quand on l'améliore.
const URL_WIDGET = "https://raw.githubusercontent.com/Schintzzo/2ksgo-225mx-op4ef-eig37/main/widget/veille-ia-widget.js";
const fm = FileManager.local();
const cache = fm.joinPath(fm.documentsDirectory(), "veille-ia-widget-code.js");
let code;
try {
  code = await new Request(URL_WIDGET).loadString();
  fm.writeString(cache, code);
} catch (e) {
  code = fm.fileExists(cache) ? fm.readString(cache) : null;
}
if (code) await eval(`(async () => {\n${code}\n})()`);
